import { GoogleOAuthClient, PromptAssembler, GmailUtils, parseAttachment } from '@g-worker/adk';
import { createLazyServices, createServices, loadConfig } from '@g-worker/adk/services';
import { gmail } from '@googleapis/gmail';
import dotenv from 'dotenv';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { findExistingDraftForThread, shouldReconcileDraft } from './lib/draftReconcile.js';
import { TraceRecorder } from './lib/pipelineTrace.js';
import { isNotFound, syncTenant } from './lib/tenantSync.js';
import { createSyncScheduler } from './lib/syncScheduler.js';
import { renewWatches, verifyPushToken, WATCH_RENEWAL_INTERVAL_MS } from './lib/pubsub.js';

import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const port = process.env.PORT || 8080;

function inferRepresentationMode(email) {
  if (!email || !email.includes('@')) return 'individual';
  const prefix = email.split('@')[0].toLowerCase();
  const teamPrefixes = ['info', 'sales', 'support', 'team', 'hello', 'contact', 'admin'];
  if (teamPrefixes.includes(prefix)) {
    return 'team';
  }
  return 'individual';
}

// The worker's composition root: config is read and services are built once,
// on first use (so importing this module in tests needs no env). The startup
// block below forces it, so a bad config fails the process at boot.
export const services = createLazyServices(() => createServices(loadConfig()));
const { store, cabinet, ai: gemini } = services;

/** Only a 404 means gone. Any other failure (a rate limit, an outage) must not read as "the user deleted the draft". */
const nullIfGone = (err) => {
  if (isNotFound(err)) return null;
  throw err;
};

/**
 * Reconciles pending drafts by checking if they were sent or deleted.
 */
export async function reconcileDrafts(gmail, store, userId, client) {
  const pending = client.pendingDrafts || [];
  if (pending.length === 0) return;

  console.log(`ðŸ” Reconciling ${pending.length} pending drafts for ${userId}...`);

  for (const p of pending) {
    try {
      // Sent from the dashboard, which already counted it and moved its card.
      if (client.activities?.some((a) => a.draftId === p.draftId && a.status === 'sent')) {
        await store.deletePendingDraft(userId, p.draftId);
        continue;
      }

      // 1. Check if the draft resource still exists in Gmail API
      const draft = await gmail.users.drafts.get({ userId: 'me', id: p.draftId, format: 'minimal' }).catch(nullIfGone);
      
      let isSent = false;
      let isDeleted = false;

      // 2. Check if the thread has ANY sent message by us
      const thread = await gmail.users.threads.get({ userId: 'me', id: p.threadId, format: 'minimal' }).catch(nullIfGone);
      const messages = thread?.data?.messages || [];
      const hasSentMessage = messages.some(m => m.labelIds?.includes('SENT'));

      if (draft) {
        // Draft still exists in Gmail! Check its labels just in case
        const labels = draft.data.message?.labelIds || [];
        if (labels.includes('SENT')) {
          isSent = true;
        } else if (hasSentMessage && !labels.includes('DRAFT')) {
          isSent = true;
        }
        // Otherwise, it's still sitting in Drafts folder, so leave it pending!
      } else {
        // Draft is gone from Gmail! It was either sent or discarded.
        if (hasSentMessage) {
          isSent = true;
        } else {
          isDeleted = true;
        }
      }

      if (isSent || isDeleted) {
        if (isSent) {
          console.log(`[Reconcile] Draft ${p.draftId} was sent.`);
          await store.incrementAnalytics(userId, 'draftsSent');
          await store.addActivity(userId, {
            id: `sent_${p.threadId}`,
            category: 'SUCCESS',
            description: `Draft for "${p.subject}" successfully sent.`
          });
        } else {
          console.log(`[Reconcile] Draft ${p.draftId} was deleted without sending.`);
        }
        await store.deletePendingDraft(userId, p.draftId);
      }
    } catch (err) {
      console.error(`âš ï¸ Failed to reconcile draft ${p.draftId}:`, err.message);
    }
  }
}

/**
 * Decides the action for a given email analysis.
 * @param {object} analysis - The AI analysis result.
 * @returns {'draft' | 'amber' | 'ignore'}
 */
export function decideAction(analysis) {
  if (!analysis || !analysis.isActionable) {
    return 'ignore';
  }
  
  const categoryUpper = (analysis.category || '').toUpperCase();
  if (categoryUpper === 'SPAM' || categoryUpper === 'NEWSLETTER') {
    return 'ignore';
  }

  const isConfident = analysis.confidenceLevel === 'HIGH' || analysis.requirementsMet === true;
  
  if (isConfident) {
    return 'draft';
  }
  
  return 'amber';
}

/**
 * Processes a single email message.
 * @param {object} emailData - The email message resource from Gmail API.
 * @param {object} client - The client state.
 * @param {object} [deps] - Mock dependencies for testing.
 */
export async function processEmail(emailData, client, deps = {}) {
  const userId = client.id;
  const s = deps.store || store;
  
  // Admission is ALLOWED_EMAILS (checked at OAuth) plus the store's
  // listActiveClients filter; there is no trial or approval gate here.

  // --- WORKER ACTIVE CHECK ---
  if (client.workerActive === false) {
    console.log(`â­ï¸ Ignored (Worker toggled off by user ${userId})`);
    return;
  }
  // ---------------------------

  // IDEMPOTENCY CHECK BY THREAD ID
  const activities = client.activities || [];
  const processedList = client.processedMessageIds || [];
  const alreadyProcessed = activities.some(a => a.emailId === emailData.id) || processedList.includes(emailData.id);
  if (alreadyProcessed) {
    console.log(`â­ï¸ Ignored (Activity already exists for thread: ${emailData.threadId})`);
    return { status: 'not_acquired' };
  }

  // Lease lock (old spec §5.4). A boolean from older test mocks is normalized.
  // With the hosted allowance on, the lease is refused up front (no model call)
  // when the account has no work slot or triage budget left. The counting
  // happens later, as the pipeline reaches each model call.
  const rawLock = s.acquireMessageLock
    ? await (deps.enforceAllowance
        ? s.acquireMessageLock(userId, emailData.id, { enforceAllowance: true })
        : s.acquireMessageLock(userId, emailData.id))
    : { acquired: true, existingDraftId: null, retryCount: 0 };
  const lock = typeof rawLock === 'boolean' ? { acquired: rawLock, existingDraftId: null, retryCount: 0 } : rawLock;
  if (lock.allowanceExhausted) {
    // Nothing was leased, and no model call was made.
    console.log(`⏹️ Stopped (email allowance used up for ${userId})`);
    return { status: 'allowance_exhausted' };
  }
  if (!lock.acquired) {
    console.log(`⏭️ Ignored (Already processed or leased: ${emailData.id})`);
    return { status: 'not_acquired' }; // leased elsewhere, done, or out of retries: no work done here
  }

  // Add to memory array to prevent processing again in the same loop
  if (!client.processedMessageIds) client.processedMessageIds = [];
  client.processedMessageIds.push(emailData.id);

  let g = deps.gmail;
  if (!g) {
    const authClient = new GoogleOAuthClient();
    if (client.refreshToken) authClient.setRefreshToken(client.refreshToken);
    g = gmail({ version: 'v1', auth: authClient.getClient() });
  }

  // Old spec §7.3 step 3: UNREAD is stripped and the lease completed only after
  // the draft / amber / ignore branch has finished. On an error the lease is
  // marked failed and UNREAD stays, so a later scan reclaims the message.
  let result;
  try {
    result = await handleLockedEmail(emailData, client, deps, s, g, lock);
  } catch (err) {
    // A failed attempt gives its work slot back; the retry reserves it again.
    if (deps.enforceAllowance) {
      await s.releaseWorkSlot(userId, emailData.id).catch((releaseErr) =>
        console.error(`[Allowance] Failed to release the slot of ${emailData.id}:`, releaseErr.message),
      );
    }
    await finalizeLock(s, userId, emailData.id, 'failed', err?.message || String(err)).catch((finalizeErr) =>
      console.error(`[Lock] Failed to mark ${emailData.id} as failed:`, finalizeErr.message),
    );
    throw err;
  }

  if (result?.action === 'allowance_exhausted') {
    // Refused mid-pipeline (triage backstop or work slots used up). The message
    // goes back to waiting, with its retry given back, and the pass stops.
    client.processedMessageIds = client.processedMessageIds.filter((id) => id !== emailData.id);
    await finalizeLock(s, userId, emailData.id, 'released');
    console.log(`⏹️ Stopped (email allowance used up for ${userId})`);
    return { status: 'allowance_exhausted' };
  }

  // Hosted: read state is the user's. Only with their setting on, and only for an
  // email that got a draft or an Amber card; nothing else is touched.
  const markRead = !deps.enforceAllowance || (client.markAsRead === true && (result?.action === 'draft' || result?.action === 'amber'));
  if (markRead) {
    try {
      await g.users.messages.modify({
        userId: 'me',
        id: emailData.id,
        requestBody: { removeLabelIds: ['UNREAD'] }
      });
      console.log(`[DEBUG] Stripped UNREAD label from ${emailData.id}`);
    } catch (err) {
      console.error(`[DEBUG] Failed to strip UNREAD label from ${emailData.id}:`, err.message);
    }
  }
  await finalizeLock(s, userId, emailData.id, 'completed');
  return { status: 'completed', ...result };
}

/** Model names for the trace. Tests pass `deps.models`; otherwise they come from config. */
function traceModels(deps) {
  if (deps.models) return deps.models;
  try {
    return services.config.ai.models;
  } catch {
    return {}; // no config (e.g. a test that injects only fakes): the trace says "unknown"
  }
}

async function finalizeLock(s, userId, messageId, outcome, error) {
  if (s.finalizeMessageLock) await s.finalizeMessageLock(userId, messageId, outcome, error);
}

/**
 * The pipeline for one message once its lease is held: triage, draft or Amber
 * card, or ignore. Returns `{ action, trace }` for every terminal outcome
 * (`trace` is null when the pipeline never ran); throws on errors.
 */
async function handleLockedEmail(emailData, client, deps, s, g, lock) {
  const userId = client.id;
  const c = deps.cabinet || cabinet;
  const gem = deps.gemini || gemini;
  const recorder = new TraceRecorder(traceModels(deps));

  const payload = emailData.payload || {};
  const headers = payload.headers || [];
  const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
  const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
  const rfcMessageId = headers.find(h => h.name === 'Message-ID')?.value || '';
  const fromEmail = GmailUtils.extractEmail(from); // renamed from toEmail for clarity
  
  
  if ((fromEmail.toLowerCase() === client.id.toLowerCase() || fromEmail.toLowerCase() === (client.email || '').toLowerCase() || fromEmail.toLowerCase() === 'me') && !subject.includes('[E2E TEST]')) {
    console.log(`[Email] ${emailData.id}: ignored, sent by the user`);
    return { action: 'ignore', trace: null };
  }
  
  // also check if the system drafted it (sometimes Gmail labels are slow)
  const pendingDrafts = client.pendingDrafts || [];
  if (pendingDrafts.some(d => d.messageId === emailData.id || d.draftId === emailData.id || d.draftId === emailData.threadId)) {
    console.log(`â­ï¸ Ignored (Message is a pending draft)`);
    return { action: 'ignore', trace: null };
  }
  
  // Logs carry ids only: senders, subjects and what an email says stay out of them.
  console.log(`[Email] Reading ${emailData.id}`);
  
  // Hosted: mail that takes no reply is settled without a model call, so it doesn't use up the account's limits.
  if (deps.enforceAllowance && GmailUtils.isAutomated(headers)) {
    console.log(`[Email] ${emailData.id}: automated, skipped`);
    return { action: 'ignore', trace: null };
  }

  const bodyText = GmailUtils.getBodyText(payload) || emailData.snippet || "No body content available.";
  const inboundAttachments = GmailUtils.getAttachments(payload);
  
  // Stage 1: Triage
  const triagePrompt = PromptAssembler.assembleForTriage(
    { sender: from, subject, body: bodyText, hasAttachments: inboundAttachments.length > 0 },
    client
  );
  // Hosted allowance: triage is counted once per message against the account's
  // backstop; at the backstop there is no model call.
  if (deps.enforceAllowance && !(await s.chargeTriage(userId, emailData.id))) {
    return { action: 'allowance_exhausted', trace: null };
  }
  const { result: triage, ms: triageMs } = await TraceRecorder.time(() => gem.triageEmail(triagePrompt));
  recorder.triage(triageMs, triage);

  if (!triage.isActionable) {
     console.log(`[Triage] ${emailData.id}: not actionable`);
     recorder.decision('ignore', 'Triage marked the email as not actionable.');
     return { action: 'ignore', trace: recorder.toJSON() };
  }

  // Hosted allowance: only an email that ends in a draft or an Amber card uses
  // one of the account's slots. The slot is reserved here, atomically, before
  // any draft-side model call (attachment OCR, drafter, judge), so concurrent
  // passes can't overshoot; it is given back below if no draft or card results.
  if (deps.enforceAllowance && !(await s.reserveWorkSlot(userId, emailData.id))) {
    return { action: 'allowance_exhausted', trace: null };
  }

  const contextStart = performance.now();

  let totalExtractedLength = 0;
  // Hosted: only the first MAX_OCR_ATTACHMENTS attachments may reach the OCR model call.
  let attachmentIndex = 0;
  for (const att of inboundAttachments) {
    const ocrAllowed = !deps.enforceAllowance || attachmentIndex++ < MAX_OCR_ATTACHMENTS;
    if (att.size > 5 * 1024 * 1024) {
      att.extractedText = `[Attached: ${att.filename} - too large to process]`;
      att.extractionFailed = true;
      continue;
    }

    try {
      const downloadFn = deps.downloadAttachment || deps.GmailUtils?.downloadAttachment || GmailUtils.downloadAttachment;
      const parseFn = deps.parseAttachment || parseAttachment;
      const buffer = await downloadFn(g, emailData.id, att.attachmentId, att.inlineData);
      // Nothing reads the stored copy back, so hosted keeps only the parsed text
      // and leaves the account's storage to the user's own files.
      if (!deps.enforceAllowance && c && typeof c.uploadInboundAttachment === 'function') {
        await c.uploadInboundAttachment(userId, emailData.id, att.filename, buffer, att.mimeType);
      }
      const text = await parseFn(buffer, att.mimeType, { ai: ocrAllowed ? gem : undefined });
      if (!text || text.trim() === '') {
        att.extractionFailed = true;
      } else if (totalExtractedLength >= 8000) {
        att.extractedText = '...[TOTAL ATTACHMENT BUDGET EXCEEDED]';
      } else {
        const remainingBudget = 8000 - totalExtractedLength;
        if (text.length > remainingBudget) {
          att.extractedText = text.slice(0, remainingBudget) + '\n...[TOTAL ATTACHMENT BUDGET EXCEEDED]';
          totalExtractedLength += remainingBudget;
        } else {
          att.extractedText = text;
          totalExtractedLength += text.length;
        }
      }
    } catch (err) {
      console.error(`Failed to process an attachment of ${emailData.id}:`, err?.message || err);
      att.extractionFailed = true;
    }
  }
  
  // Stage 2: Draft
  const tone = client.tone || "Professional & Warm";
  const cabinetFiles = (await s.getFilesFromRegistry(userId, client.cabinet || [])) || [];
  const learnedRules = client.learnedRules || [];
  const fullPrompt = PromptAssembler.assemble({
    userName: client.name || "The User",
    businessContext: client.businessContext,
    contact: (client.contacts || {})[fromEmail],
    learnedRules,
    email: { sender: from, subject, body: bodyText, attachments: inboundAttachments },
    workerIdentity: client.workerIdentity,
    tone,
    cabinet: cabinetFiles,
    representationMode: client.representationMode || inferRepresentationMode(client.email || client.id)
  });

  recorder.context(Math.round(performance.now() - contextStart), {
    cabinetFiles: cabinetFiles.map((f) => f.name),
    rulesApplied: learnedRules.length,
    promptChars: fullPrompt.length,
  });

  const { result: analysis, ms: draftMs } = await TraceRecorder.time(() => gem.draftEmailWithContext(fullPrompt));
  recorder.draft(draftMs, analysis);
  
  // Merge triage data to satisfy decideAction
  analysis.category = triage.category;
  analysis.isActionable = triage.isActionable;
  analysis.priority = triage.priority;
  
  await s.incrementAnalytics(userId, 'emailsAnalyzed');
  console.log(`dY - AI Analysis: Category=${analysis.category}, Confidence=${analysis.confidenceLevel}, CabinetFiles=${(client.cabinet || []).length}`);

  let action = decideAction(analysis);
  let decisionReason = decisionReasonFor(action, analysis);
  let attachments = [];

  if (action === 'draft') {
    const missingAttachments = [];
    
    for (const uuid of (analysis.attachment_uuids || [])) {
      // Enforce Active State Security Lock
      if (!(client.cabinet || []).includes(uuid)) {
        console.warn(`[Security Lock] AI attempted to attach inactive or hallucinated UUID: ${uuid}`);
        missingAttachments.push(`[Invalid UUID Requested: ${uuid}]`);
        continue;
      }
      
      const fileItem = await s.getFileFromRegistry(userId, uuid);
      
      if (fileItem) {
        const fileBuffer = await c.downloadFile(userId, fileItem.storageName);
        if (fileBuffer) {
          attachments.push({ filename: fileItem.name, contentType: GmailUtils.getMimeType(fileItem.name), base64Data: fileBuffer.toString('base64') });
        } else {
          missingAttachments.push(fileItem.name);
        }
      } else {
        missingAttachments.push(`[Metadata missing for ${uuid}]`);
      }
    }

    if (missingAttachments.length > 0) {
      console.log(`Overriding to Amber Card: ${missingAttachments.length} requested attachment(s) not found in the cabinet`);
      action = 'amber';
      decisionReason = `The draft asked for ${missingAttachments.length} Cabinet file(s) that are not available.`;
      analysis.missingContext = `I intended to attach these files but couldn't find them in the cabinet: ${missingAttachments.join(', ')}. Please upload them or provide the information.`;
      analysis.requirements = missingAttachments;
    }
  }

  if (action === 'draft') {
    console.log("Evaluating draft...");
    const { result: evalResult, ms: judgeMs } = await TraceRecorder.time(() => gem.evaluateDraft({
        originalEmail: bodyText,
        draftResponse: analysis.draftResponse,
        context: fullPrompt,
        attachments: attachments.map(a => a.filename)
    }));
    recorder.judge(judgeMs, evalResult);

    if (!evalResult.cleared) {
        console.log(`Eval failed: ${evalResult.failed_rubric}`);
        if (evalResult.retryable) {
            console.log("Retrying draft based on critique...");
            const { result: revisedAnalysis, ms: redraftMs } = await TraceRecorder.time(() => gem.draftEmailWithContext(
                fullPrompt + `\n\n[JUDGE CRITIQUE]: The previous draft failed quality checks. Reason: ${evalResult.critique}\n\nPlease revise the draft to address this feedback.`
            ));
            recorder.draft(redraftMs, revisedAnalysis);

            const { result: retryEval, ms: rejudgeMs } = await TraceRecorder.time(() => gem.evaluateDraft({
                originalEmail: bodyText,
                draftResponse: revisedAnalysis.draftResponse,
                context: fullPrompt,
                attachments: attachments.map(a => a.filename)
            }));
            recorder.judge(rejudgeMs, retryEval);

            if (!retryEval.cleared) {
                console.log(`Retry failed: ${retryEval.failed_rubric}. Downgrading to Amber.`);
                action = 'amber';
                decisionReason = `The judge rejected the revised draft too (${retryEval.failed_rubric || 'quality check'}).`;
                analysis.missingContext = `I attempted to draft a response but it failed quality checks: ${retryEval.critique}`;
            } else {
                console.log("Retry succeeded.");
                decisionReason = 'The judge cleared the revised draft.';
                analysis.draftResponse = revisedAnalysis.draftResponse;
            }
        } else {
            console.log("Terminal failure. Downgrading to Amber.");
            action = 'amber';
            decisionReason = `The judge rejected the draft and it can't be retried (${evalResult.failed_rubric || 'quality check'}).`;
            analysis.missingContext = `I couldn't write a safe draft because it failed quality checks (${evalResult.failed_rubric}): ${evalResult.critique}`;
        }
    } else {
        decisionReason = 'The judge cleared the draft.';
    }

    if (action === 'draft') {
      recorder.decision('draft', decisionReason);

      // Old spec §7.2–7.3: on a retry, adopt the draft an earlier attempt may
      // have created before it crashed, instead of making a second one.
      let draftData = null;
      if (shouldReconcileDraft(lock)) {
        const pending = client.pendingDrafts || [];
        const otherMessagesDrafts = pending
          .filter(d => d.threadId === emailData.threadId && d.sourceMessageId && d.sourceMessageId !== emailData.id)
          .map(d => d.draftId);
        draftData = await findExistingDraftForThread(g, emailData.threadId, lock.existingDraftId, pending, {
          excludeDraftIds: otherMessagesDrafts,
        });
      }

      const adopted = Boolean(draftData);
      if (!draftData) {
        const rawMessage = GmailUtils.makeEmail(fromEmail, "me", subject, analysis.draftResponse, rfcMessageId, attachments);
        const draftRes = await g.users.drafts.create({
          userId: 'me',
          requestBody: { message: { raw: rawMessage, threadId: emailData.threadId } }
        });
        draftData = draftRes.data;
      } else {
        console.log(`[Crash Recovery] Adopted existing Gmail draft ${draftData.id} for thread ${emailData.threadId}`);
      }

      // Recorded before any other write, so a crash after this point is
      // recovered through drafts.get on the recorded id.
      if (s.recordMessageDraftCreated) {
        await s.recordMessageDraftCreated(userId, emailData.id, draftData.id);
      }

      await s.addPendingDraft(userId, {
        draftId: draftData.id,
        messageId: draftData.message?.id,
        threadId: emailData.threadId,
        subject,
        rfcMessageId,
        sourceMessageId: emailData.id
      });

      // Count each Gmail draft once. An adopted draft that was already stored
      // as pending was counted by the attempt that crashed; one that wasn't
      // stored yet was not, since the count comes after addPendingDraft.
      const alreadyCounted = adopted && (client.pendingDrafts || []).some(d => d.draftId === draftData.id);
      if (!alreadyCounted) await s.incrementAnalytics(userId, 'draftsCreated');
      await s.addActivity(userId, {
        // Stable per message, so a retry replaces the card instead of adding a second one.
        id: `draft_${emailData.threadId}_${emailData.id}`,
        draftId: draftData.id,
        trace: recorder.toJSON(),
        category: analysis.category.toUpperCase(),
        description: `Draft created for "${subject}"`,
        threadId: emailData.threadId,
        emailId: emailData.id,
        sender: from,
        subject,
        body: bodyText,
        draftBody: analysis.draftResponse,
        missingContext: analysis.missingContext,
        rfcMessageId,
        attachments: attachments.map(a => a.filename)
      });

      console.log(`âœ… Draft Created: ${draftData.id}`);
      return { action: 'draft', trace: recorder.toJSON() };
    }
  }

  if (action === 'amber') {
    // CREATE AMBER CARD
    const amberId = `amber_${emailData.threadId}`;
    recorder.decision('amber', decisionReason);
    
    let missingContextMessage = analysis.missingContext;
    const categoryUpper = (analysis.category || '').toUpperCase();

    if (!missingContextMessage) {
      missingContextMessage = "I am missing some files or context needed to write a complete draft. Could you provide the details or upload the necessary documents below?";
    }

    await s.addActivity(userId, {
      id: amberId,
      timestamp: new Date().toISOString(),
      category: categoryUpper,
      type: "context_needed",
      description: `Context needed for "${subject}"`,
      missingContext: missingContextMessage,
      requirements: analysis.requirements || [],
      sender: from,
      subject: subject,
      body: bodyText,
      draftBody: analysis.draftResponse,
      emailId: emailData.id,
      threadId: emailData.threadId,
      rfcMessageId: rfcMessageId,
      trace: recorder.toJSON(),
      attachments: inboundAttachments.map(a => ({
        filename: a.filename || "Unnamed File",
        extractedText: a.extractedText || null,
        extractionFailed: a.extractionFailed || false
      }))
    });
    console.log(`âš ï¸ Amber Card Created: ${amberId}`);
    return { action: 'amber', trace: recorder.toJSON() };
  }

  // IGNORE (after triage said the email is actionable: spam or newsletter): not real work, so no slot.
  if (deps.enforceAllowance) await s.releaseWorkSlot(userId, emailData.id);
  recorder.decision('ignore', decisionReason);
  console.log(`â­ï¸ Ignored (Non-Actionable/Notification)`);
  return { action: 'ignore', trace: recorder.toJSON() };
}

/** Plain-language reason for `decideAction`'s choice, for the trace's decision step. */
function decisionReasonFor(action, analysis) {
  if (action === 'draft') return 'Confident enough to draft.';
  if (action === 'amber') {
    return `Not confident enough to draft (confidence ${analysis.confidenceLevel || 'unknown'}, requirements not met).`;
  }
  const category = (analysis?.category || '').toUpperCase();
  if (category === 'SPAM' || category === 'NEWSLETTER') return `${category} is never drafted.`;
  return 'The drafting step marked the email as not actionable.';
}

// ---------------------------------------------------------------------------
// Sync (spec §6.2): a poll loop by default; Pub/Sub push is optional.
// ---------------------------------------------------------------------------

/**
 * Whether the worker should sync this tenant at all: only the user's worker
 * toggle. Admission is ALLOWED_EMAILS at OAuth time, and `listActiveClients`
 * only returns the 'approved' / 'hired' clients the callback writes; there is
 * no trial or approval gate. `processEmail` checks the same toggle per message.
 */
export function checkClient(client) {
  if (client.workerActive === false) {
    return { ok: false, reason: 'worker switched off' };
  }
  return { ok: true };
}

/** `config.sync`, or poll-only defaults when no config was loaded (tests). */
function syncConfig() {
  return services.config?.sync ?? {};
}

function isPushMode() {
  return Boolean(syncConfig().pubsubTopic);
}

/**
 * Seams the HTTP handlers and the sync loop go through, so tests can replace
 * Gmail, the onboarding scanner and the OIDC verifier without network access.
 */
export const workerHooks = {
  /** Gmail API client for a tenant. */
  gmailFor(client) {
    const authClient = new GoogleOAuthClient();
    authClient.setRefreshToken(client.refreshToken);
    return gmail({ version: 'v1', auth: authClient.getClient() });
  },
  /** Runs the onboarding scan (F4) for a client that has a refresh token. */
  async runInboxScan(client) {
    const { InboxScanner } = await import('@g-worker/adk');
    const authClient = new GoogleOAuthClient();
    authClient.setRefreshToken(client.refreshToken);
    await new InboxScanner(authClient, services.ai, services.store, client.id, {
      enforceAllowance: services.config.allowance.enforce,
    }).runFullScan();
  },
  /** OIDC token verifier for the webhook; `undefined` means google-auth-library's. */
  pushVerifier: undefined,
};

/** Onboarding scans running in this process, by user id. */
const runningScans = new Map();

/** Starts the onboarding scan in the background unless one is already running here. */
function startInboxScan(client) {
  if (runningScans.has(client.id)) return { started: false, promise: runningScans.get(client.id) };
  const promise = Promise.resolve()
    .then(() => workerHooks.runInboxScan(client))
    .catch((err) => console.error(`[Onboarding] Scan failed for ${client.id}: ${err.message}`))
    .finally(() => runningScans.delete(client.id));
  runningScans.set(client.id, promise);
  return { started: true, promise };
}

/** Whether this instance limits each account to its email allowance (hosted trial). Off for self-hosters. */
function allowanceEnforced() {
  try {
    return Boolean(services.config.allowance?.enforce);
  } catch {
    return false; // no config (a test that injects only fakes)
  }
}

/** One sync pass for one tenant, wired to the worker's services. */
export function runTenantSync(userId, { shouldStop } = {}) {
  return syncTenant(userId, {
    enforceAllowance: allowanceEnforced(),
    store,
    gmailFor: (client) => workerHooks.gmailFor(client),
    processEmail,
    reconcileDrafts,
    checkClient,
    messageDeps: () => ({ cabinet, gemini }),
    shouldStop,
    // A scan left 'scanning' by a process that died is restarted here.
    onClientLoaded: (client) => {
      if (client.scanStatus === 'scanning' && !runningScans.has(client.id)) {
        console.log(`[Sync] Restarting the interrupted onboarding scan for ${client.id}.`);
        startInboxScan(client);
      }
    },
  });
}

let scheduler;
/** The process-wide scheduler, built on first use. */
export function getScheduler() {
  if (!scheduler) {
    const sync = syncConfig();
    const topic = sync.pubsubTopic;
    scheduler = createSyncScheduler({
      listTenants: () => store.listActiveClients(),
      syncTenant: (userId, ctx) => runTenantSync(userId, ctx),
      intervalMs: (sync.intervalSeconds ?? 60) * 1000,
      // Push mode only. Poll-only instances never call users.watch.
      periodicJobs: topic
        ? [{
            name: 'watch renewal',
            intervalMs: WATCH_RENEWAL_INTERVAL_MS,
            run: () => renewWatches({ store, gmailFor: (c) => workerHooks.gmailFor(c), topic }),
          }]
        : [],
    });
  }
  return scheduler;
}

/** Replaces the scheduler (tests). */
export function setScheduler(next) {
  scheduler = next;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

/**
 * Timing-safe API key verification against WORKER_API_KEY.
 */
function verifyWorkerApiKey(req) {
  const apiKey = req.headers['x-api-key'] || req.headers['authorization'];
  const expectedKey = process.env.WORKER_API_KEY;
  if (!apiKey || !expectedKey) return false;
  try {
    const aBuf = Buffer.from(apiKey);
    const eBuf = Buffer.from(expectedKey);
    if (aBuf.length === eBuf.length) {
      return crypto.timingSafeEqual(aBuf, eBuf);
    }
  } catch {
    return false;
  }
  return false;
}

const MAX_BODY_BYTES = 64 * 1024;

/** Hosted: attachments per email that may reach the OCR model call (a scanned PDF costs one call each). */
const MAX_OCR_ATTACHMENTS = 3;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > MAX_BODY_BYTES) reject(Object.assign(new Error('Body too large'), { statusCode: 413 }));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function send(res, status, body, contentType = 'text/plain') {
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

/**
 * POST /webhook: a Gmail Pub/Sub push (push mode only). The OIDC token is
 * checked before the body is read (F3). The tenant's sync runs in the
 * background, so Pub/Sub gets its ack at once; the poll loop is the safety net.
 */
async function handleWebhook(req, res, body) {
  if (!isPushMode()) return send(res, 404, 'Not Found');

  const sync = syncConfig();
  try {
    await verifyPushToken(req.headers.authorization, {
      audience: sync.webhookAudience,
      serviceAccountEmail: sync.pubsubPushServiceAccount,
      ...(workerHooks.pushVerifier ? { verifier: workerHooks.pushVerifier } : {}),
    });
  } catch (err) {
    console.warn(`[Webhook] Rejected: ${err.message}`);
    return send(res, 401, 'Unauthorized');
  }

  let emailAddress;
  try {
    const payload = JSON.parse(await body);
    const data = JSON.parse(Buffer.from(payload?.message?.data || '', 'base64').toString('utf-8') || '{}');
    emailAddress = typeof data.emailAddress === 'string' ? data.emailAddress.toLowerCase() : '';
  } catch {
    return send(res, 400, 'Bad Request');
  }
  if (!emailAddress) return send(res, 400, 'No emailAddress in payload');

  const activeClients = await store.listActiveClients();
  const client = activeClients.find((c) => (c.email || '').toLowerCase() === emailAddress);
  if (!client) {
    console.log(`[Webhook] ${emailAddress} is not an active client. Ignoring.`);
    return send(res, 200, 'OK'); // ack, so Pub/Sub doesn't redeliver
  }

  getScheduler().trigger(client.id);
  return send(res, 200, 'OK');
}

/**
 * POST /scan-onboarding { userId }: runs InboxScanner.runFullScan in the
 * background and answers 202 at once (F4). The dashboard calls this after OAuth.
 */
async function handleScanOnboarding(req, res, body) {
  if (!verifyWorkerApiKey(req)) return send(res, 401, 'Unauthorized');

  let userId;
  try {
    userId = JSON.parse(await body)?.userId;
  } catch {
    return send(res, 400, 'Bad Request');
  }
  if (typeof userId !== 'string' || !userId) return send(res, 400, 'userId is required');

  const client = await store.getClientFull(userId);
  if (!client) return send(res, 404, 'Unknown client');
  if (!client.refreshToken) return send(res, 409, 'Client has no Gmail connection');

  const { started } = startInboxScan(client);
  return send(res, 202, { status: started ? 'started' : 'already running' }, 'application/json');
}

const server = http.createServer(async (req, res) => {
  const route = (req.url || '').split('?')[0];
  // Start reading the body before any await, so no data event is missed.
  const body = req.method === 'POST' ? readBody(req) : Promise.resolve('');
  body.catch(() => {}); // a handler that never reads it must not leave a rejection unhandled
  try {
    if (req.method === 'GET' && route === '/health') {
      return send(res, 200, 'ok');
    }
    if (req.method === 'POST' && route === '/webhook') {
      return await handleWebhook(req, res, body);
    }
    if (req.method === 'POST' && route === '/scan-onboarding') {
      return await handleScanOnboarding(req, res, body);
    }
    // Manual "sync every tenant now" (ops). Answers at once; the pass runs in the background.
    if (req.method === 'POST' && route === '/scan') {
      if (!verifyWorkerApiKey(req)) return send(res, 401, 'Unauthorized');
      getScheduler().tick();
      return send(res, 202, 'Sync pass started');
    }
    return send(res, 404, 'Not Found');
  } catch (err) {
    console.error(`[HTTP] ${req.method} ${route} failed:`, err);
    if (!res.headersSent) send(res, err.statusCode || 500, err.statusCode === 413 ? 'Payload Too Large' : 'Internal Server Error');
  }
});

/** How long shutdown waits for the in-flight message before exiting anyway. */
const SHUTDOWN_TIMEOUT_MS = 90_000;

/**
 * Graceful shutdown: stop accepting requests, stop claiming tenants, let the
 * in-flight message finish, then resolve. A message cut off by the timeout (or
 * a SIGKILL) is recovered by its lease and draft reconciliation on restart.
 */
export async function shutdownWorker(signal = 'shutdown') {
  console.log(`[Shutdown] ${signal}: finishing the in-flight message, then exiting.`);
  server.close();
  await getScheduler().stop();
  console.log('[Shutdown] Done.');
}

// Not when another module imports this one (the dashboard's Scan & draft route).
const isEntryPoint = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;

if (process.env.NODE_ENV !== 'test' && !isEntryPoint) {
  // Imported by another module (the dashboard's Scan & draft route): nothing starts. Said once, so a
  // worker launched in an unusual way (a symlinked path, a wrapper) doesn't exit without a word.
  console.log('[Worker] index.js was imported, not run as the entry point: the server and sync loop are not started.');
}

if (process.env.NODE_ENV !== 'test' && isEntryPoint) {
  services.getServices(); // Fail fast on invalid config (throws a ConfigError listing every problem).

  const sync = syncConfig();
  server.listen(port, () => {
    console.log(
      `Gmail Worker listening on port ${port}; syncing every ${sync.intervalSeconds}s` +
        (sync.pubsubTopic ? ` with Pub/Sub push on ${sync.pubsubTopic}.` : ' (poll only).'),
    );
  });
  getScheduler().start();

  let shuttingDown = false;
  const onSignal = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    setTimeout(() => {
      console.error(`[Shutdown] Still busy after ${SHUTDOWN_TIMEOUT_MS / 1000}s; exiting anyway.`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    shutdownWorker(signal).then(
      () => process.exit(0),
      (err) => {
        console.error('[Shutdown] Failed:', err);
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', () => onSignal('SIGTERM'));
  process.on('SIGINT', () => onSignal('SIGINT'));
}

export { server };
