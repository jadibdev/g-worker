import { GoogleOAuthClient, PromptAssembler, GmailUtils, parseAttachment } from '@plaintextops/adk';
import { createLazyServices, createServices, loadConfig } from '@plaintextops/adk/services';
import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import dotenv from 'dotenv';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { findExistingDraftForThread, shouldReconcileDraft } from './lib/draftReconcile.js';
import { TraceRecorder } from './lib/pipelineTrace.js';

import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const port = process.env.PORT || 8080;
const PUBSUB_TOPIC = process.env.GMAIL_PUBSUB_TOPIC || 'projects/plaintextops/topics/gmail-notifications';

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

/**
 * Reconciles pending drafts by checking if they were sent or deleted.
 */
async function reconcileDrafts(gmail, store, userId, client) {
  const pending = client.pendingDrafts || [];
  if (pending.length === 0) return;

  console.log(`ðŸ” Reconciling ${pending.length} pending drafts for ${userId}...`);

  for (const p of pending) {
    try {
      // 1. Check if the draft resource still exists in Gmail API
      const draft = await gmail.users.drafts.get({ userId: 'me', id: p.draftId }).catch(() => null);
      
      let isSent = false;
      let isDeleted = false;

      // 2. Check if the thread has ANY sent message by us
      const thread = await gmail.users.threads.get({ userId: 'me', id: p.threadId }).catch(() => null);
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
          console.log(`âœ… SUCCESS: Draft for "${p.subject}" was sent. Thread: ${p.threadId}`);
          await store.incrementAnalytics(userId, 'draftsSent');
          await store.addActivity(userId, {
            id: `sent_${p.threadId}`,
            category: 'SUCCESS',
            description: `Draft for "${p.subject}" successfully sent.`
          });
        } else {
          console.log(`ðŸ—‘ï¸ INFO: Draft for "${p.subject}" was deleted without sending. Thread: ${p.threadId}`);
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
  
  // --- STATUS CHECK (Launch Gate) ---
  if ((client.status !== 'approved' && client.status !== 'hired')) {
    console.log(`â­ï¸ Ignored (Client status is '${client.status}', required: 'approved' for ${userId})`);
    return;
  }
  // -----------------------------------

  // --- TRIAL LIMIT CHECK ---
  const draftsCreated = client.draftsCreated || 0;
  const trialStartedAt = client.trialStartedAt ? new Date(client.trialStartedAt).getTime() : 0;
  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;

  const isTrialExpired = client.status !== 'hired' && (draftsCreated >= 50 || (trialStartedAt ? daysPassed > 14 : false));
  if (isTrialExpired) {
    console.log(`â­ï¸ Ignored (Trial Expired for ${userId})`);
    return;
  }
  // -------------------------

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
    return;
  }

  // Lease lock (old spec §5.4). A boolean from older test mocks is normalized.
  const rawLock = s.acquireMessageLock
    ? await s.acquireMessageLock(userId, emailData.id)
    : { acquired: true, existingDraftId: null, retryCount: 0 };
  const lock = typeof rawLock === 'boolean' ? { acquired: rawLock, existingDraftId: null, retryCount: 0 } : rawLock;
  if (!lock.acquired) {
    console.log(`⏭️ Ignored (Already processed or leased: ${emailData.id})`);
    return;
  }

  // Add to memory array to prevent processing again in the same loop
  if (!client.processedMessageIds) client.processedMessageIds = [];
  client.processedMessageIds.push(emailData.id);

  let g = deps.gmail;
  if (!g) {
    const authClient = new GoogleOAuthClient();
    if (client.refreshToken) authClient.setRefreshToken(client.refreshToken);
    g = google.gmail({ version: 'v1', auth: authClient.getClient() });
  }

  // Old spec §7.3 step 3: UNREAD is stripped and the lease completed only after
  // the draft / amber / ignore branch has finished. On an error the lease is
  // marked failed and UNREAD stays, so a later scan reclaims the message.
  let result;
  try {
    result = await handleLockedEmail(emailData, client, deps, s, g, lock);
  } catch (err) {
    await finalizeLock(s, userId, emailData.id, 'failed', err?.message || String(err)).catch((finalizeErr) =>
      console.error(`[Lock] Failed to mark ${emailData.id} as failed:`, finalizeErr.message),
    );
    throw err;
  }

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
  
  console.log(`[DEBUG LOOP] msgId=${emailData.id} threadId=${emailData.threadId} from=${from} fromEmail=${fromEmail} client.id=${client.id} isSelf=${fromEmail.toLowerCase() === client.id.toLowerCase()}`);
  
  if ((fromEmail.toLowerCase() === client.id.toLowerCase() || fromEmail.toLowerCase() === (client.email || '').toLowerCase() || fromEmail.toLowerCase() === 'me') && !subject.includes('[E2E TEST]')) {
    console.log(`â­ï¸ Ignored (Message from self: ${fromEmail})`);
    return { action: 'ignore', trace: null };
  }
  
  // also check if the system drafted it (sometimes Gmail labels are slow)
  const pendingDrafts = client.pendingDrafts || [];
  console.log(`[DEBUG PENDING] pendingDrafts count=${pendingDrafts.length}. Checking msgId=${emailData.id}`);
  if (pendingDrafts.some(d => d.messageId === emailData.id || d.draftId === emailData.id || d.draftId === emailData.threadId)) {
    console.log(`â­ï¸ Ignored (Message is a pending draft)`);
    return { action: 'ignore', trace: null };
  }
  
  console.log(`--------------------------------------------------`);
  console.log(`ðŸ“§ Reading: "${subject}"`);
  
  const bodyText = GmailUtils.getBodyText(payload) || emailData.snippet || "No body content available.";
  const inboundAttachments = GmailUtils.getAttachments(payload);
  
  // Stage 1: Triage
  const triagePrompt = PromptAssembler.assembleForTriage(
    { sender: from, subject, body: bodyText, hasAttachments: inboundAttachments.length > 0 },
    client
  );
  const { result: triage, ms: triageMs } = await TraceRecorder.time(() => gem.triageEmail(triagePrompt));
  recorder.triage(triageMs, triage);

  if (!triage.isActionable) {
     console.log(`[Triage] Ignored non-actionable email. Intent: ${triage.senderIntent}`);
     recorder.decision('ignore', 'Triage marked the email as not actionable.');
     return { action: 'ignore', trace: recorder.toJSON() };
  }

  const contextStart = performance.now();

  let totalExtractedLength = 0;
  for (const att of inboundAttachments) {
    if (att.size > 5 * 1024 * 1024) {
      att.extractedText = `[Attached: ${att.filename} - too large to process]`;
      att.extractionFailed = true;
      continue;
    }

    try {
      const downloadFn = deps.downloadAttachment || deps.GmailUtils?.downloadAttachment || GmailUtils.downloadAttachment;
      const parseFn = deps.parseAttachment || parseAttachment;
      const buffer = await downloadFn(g, emailData.id, att.attachmentId, att.inlineData);
      if (c && typeof c.uploadInboundAttachment === 'function') {
        await c.uploadInboundAttachment(userId, emailData.id, att.filename, buffer, att.mimeType);
      }
      const text = await parseFn(buffer, att.mimeType, { ai: gem });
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
      console.error(`Failed to process attachment ${att.filename}:`, err);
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
      console.log(`âš ï¸ Overriding to Amber Card: AI requested attachments not found in cabinet: ${missingAttachments.join(', ')}`);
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
        console.log(`Eval failed: ${evalResult.failed_rubric} - ${evalResult.critique}`);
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

  // IGNORE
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

/**
 * Standalone async function to perform the scan inbox operations.
 * Fulfills a modular architecture suitable for Cloud Scheduler (HTTP triggers)
 * and future Pub/Sub webhook triggers.
 */
export async function scanInbox(userId = "default-user", deps = {}) {
  const s = deps.store || store;
  const c = deps.cabinet || cabinet;
  const gem = deps.gemini || gemini;
  console.log(`=== Starting inbox scan for user: ${userId} ===`);

  // 1. Update heartbeat (THE CIRCUIT BREAKER)
  try {
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Handshake Timeout (5s)")), 5000));
    await Promise.race([s.updateHeartbeat(userId), timeout]);
  } catch (e) {
    console.error(`[CRITICAL] Database Offline or Hanging: ${e.message}`);
    throw e;
  }

  // 2. Fetch latest client state
  const client = await s.getClient(userId);
  if (!client) {
    console.log(`[Worker] User ${userId} not found.`);
    return;
  }

  if ((client.status !== 'approved' && client.status !== 'hired')) {
    console.log(`[Worker] User ${userId} is not approved (status: ${client.status}). Skipping scan...`);
    return;
  }

  const draftsCreated = client.draftsCreated || 0;
  const trialStartedAt = client.trialStartedAt ? new Date(client.trialStartedAt).getTime() : 0;
  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;
  const isTrialExpired = client.status !== 'hired' && (draftsCreated >= 50 || (trialStartedAt ? daysPassed > 14 : false));
  if (isTrialExpired) {
    console.log(`[Worker] Trial expired for ${userId} (draftsCreated: ${draftsCreated}). Skipping scan.`);
    return;
  }

  if (!client.refreshToken) {
    console.log(`[Worker] No refresh token for ${userId}. Skipping...`);
    return;
  }

  // 3. Prepare Gmail Auth
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });

  // 4. Reconcile drafts (Safe Loop)
  try {
    await reconcileDrafts(gmail, s, userId, client);
  } catch (err) {
    console.error(`âš ï¸ Reconciliation failed for ${userId}, skipping to scan:`, err.message);
  }

  // 5. Scan Recovery
  if (client.scanStatus === 'scanning') {
    console.log(`[Worker] Detected stuck scan for ${userId}. Attempting recovery...`);
    const { InboxScanner } = await import('@plaintextops/adk');
    const scanner = new InboxScanner(authClient, gem, s, userId);
    // Await recovery so Cloud Run doesn't freeze the CPU mid-recovery
    await scanner.runFullScan().catch(e => console.error(`[Worker] Scan recovery failed:`, e.message));
  }

  // 5.5 Watch Lifecycle Management
  try {
    const now = Date.now();
    const expirationThreshold = 48 * 60 * 60 * 1000; // 48 hours
    const isWatchExpiredOrNear = !client.watchExpiration || (new Date(client.watchExpiration).getTime() - now < expirationThreshold);
    
    if (isWatchExpiredOrNear && PUBSUB_TOPIC) {
      console.log(`[Worker] Initializing/Renewing push notification watch for ${userId}...`);
      const watchRes = await gmail.users.watch({
        userId: 'me',
        requestBody: {
          labelIds: ['INBOX'],
          topicName: PUBSUB_TOPIC
        }
      });
      await s.updateWatchStatus(userId, watchRes.data.historyId, watchRes.data.expiration);
      client.historyId = watchRes.data.historyId;
    }
  } catch (err) {
    console.error(`âš ï¸ Failed to set up push watch for ${userId}:`, err.message);
  }

  // 6. Fetch Inbox
  const response = await gmail.users.messages.list({
    userId: 'me',
    q: 'is:unread label:INBOX -label:SENT -label:DRAFT',
    maxResults: 10,
  });

  const messages = response.data.messages || [];
  if (messages.length === 0) {
    console.log("No new emails.");
    return;
  }

  const threadsHandledThisLoop = new Set();
  console.log(`DEBUG: iterating over ${messages.length} messages`);
  for (const msg of messages) {
    if (threadsHandledThisLoop.has(msg.threadId)) {
      console.log(`DEBUG: skipping ${msg.id} because thread handled`);
      continue;
    }

    const processedList = client.processedMessageIds || [];
    if (processedList.includes(msg.id)) {
      console.log(`DEBUG: skipping ${msg.id} because already processed`);
      continue;
    }

    try {
      const msgData = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
      const emailData = msgData.data;

      console.log(`DEBUG: calling processEmail for ${msg.id}`);
      await processEmail(emailData, client, { gmail, store: s, cabinet: c, gemini: gem });
      threadsHandledThisLoop.add(msg.threadId);
    } catch (err) {
      console.error(`âŒ Failed to process email ${msg.id}:`, err.message);
    }
    
    // Add a short 2 second delay between messages to respect Google AI rate limits without timing out Cloud Run
    console.log("Waiting 2 seconds between messages...");
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  console.log("DEBUG: scanInbox loop finished");
}

/**
 * Webhook notification handler for Pub/Sub partial sync.
 */
export async function handlePubSubNotification(notificationData, client, deps = {}) {
  const userId = client?.id;

  // 0. Launch Gate: Refuse to process if client is not approved
  if (!client || (client.status !== 'approved' && client.status !== 'hired')) {
    console.log(`[Pub/Sub] Refusing to process client ${userId} with status: '${client?.status}' (requires 'approved')`);
    return;
  }

  // 0.5. Trial Expiration Check
  const draftsCreated = client.draftsCreated || 0;
  const trialStartedAt = client.trialStartedAt ? new Date(client.trialStartedAt).getTime() : 0;
  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;
  const isTrialExpired = client.status !== 'hired' && (draftsCreated >= 50 || (trialStartedAt ? daysPassed > 14 : false));
  if (isTrialExpired) {
    console.log(`[Pub/Sub] Trial expired for ${userId} (draftsCreated: ${draftsCreated}). Skipping notification.`);
    return;
  }

  let g = deps.gmail;
  if (!g) {
    const authClient = new GoogleOAuthClient();
    if (client.refreshToken) authClient.setRefreshToken(client.refreshToken);
    g = google.gmail({ version: 'v1', auth: authClient.getClient() });
  }
  const s = deps.store || store;
  
  // 1. Update heartbeat (THE CIRCUIT BREAKER)
  try {
    await s.updateHeartbeat(userId);
  } catch (hbErr) {
    console.error(`[Heartbeat] Failed to update heartbeat for ${userId}`, hbErr);
  }
  
  // 1.5. Reconcile Sent Drafts
  try {
    await reconcileDrafts(g, s, userId, client);
  } catch (e) {
    console.error(`[Pub/Sub] Error reconciling drafts for ${userId}:`, e.message);
  }
  
  if (!client.historyId) {
    console.log(`[Pub/Sub] No historyId found for ${userId}, skipping partial sync.`);
    return;
  }

  try {
    const response = await g.users.history.list({
      userId: 'me',
      startHistoryId: client.historyId
    });

    const histories = response.data.history || [];
    let newHistoryId = response.data.historyId;

    const messagesToProcess = new Set();
    for (const h of histories) {
      const messagesAdded = h.messagesAdded || [];
      for (const m of messagesAdded) {
        messagesToProcess.add(m.message.id);
      }
    }

    if (messagesToProcess.size === 0) {
      if (newHistoryId && newHistoryId !== client.historyId) {
        await s.updateWatchStatus(userId, newHistoryId, client.watchExpiration);
      }
      return;
    }

    const threadsHandledThisLoop = new Set();
    const processedList = client.processedMessageIds || [];

    for (const msgId of messagesToProcess) {
      if (processedList.includes(msgId)) continue;
      
      const msgData = await g.users.messages.get({ userId: 'me', id: msgId, format: 'full' }).catch(() => null);
      if (!msgData) continue;
      
      const emailData = msgData.data;
      const labels = emailData.labelIds || [];
      if (labels.includes('DRAFT') || labels.includes('SENT') || !labels.includes('INBOX')) continue;
      if (threadsHandledThisLoop.has(emailData.threadId)) continue;
      
      await processEmail(emailData, client, deps);
      threadsHandledThisLoop.add(emailData.threadId);
    }

    if (newHistoryId && newHistoryId !== client.historyId) {
      await s.updateWatchStatus(userId, newHistoryId, client.watchExpiration);
    }
    
  } catch (err) {
    console.error(`[Pub/Sub] History sync failed for ${userId}:`, err.message);
    if (err.code === 404 || err.message.includes('historyId')) {
      console.log(`[Pub/Sub] HistoryId expired. Falling back to full scan for ${userId}.`);
      await scanInbox(userId);
    }
  }
}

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

// HTTP Server trigger for Cloud Scheduler and future webhook integrations
const server = http.createServer(async (req, res) => {
  console.log(`ðŸ“¥ [HTTP] Request received: ${req.method} ${req.url}`);

  // 1. Health check route (unauthenticated for Cloud Run)
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  if (req.url === '/webhook' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk.toString());
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body);
        if (!payload.message || !payload.message.data) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          res.end('Bad Request');
          return;
        }

        const dataStr = Buffer.from(payload.message.data, 'base64').toString('utf-8');
        const dataObj = JSON.parse(dataStr);
        const emailAddress = dataObj.emailAddress;

        if (!emailAddress) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          res.end('No emailAddress in payload');
          return;
        }

        // 1. OIDC Token Verification
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
          const token = authHeader.split(' ')[1];
          const oAuth2Client = new OAuth2Client();
          try {
            const ticket = await oAuth2Client.verifyIdToken({
              idToken: token,
              audience: `https://${req.headers.host}${req.url}`,
            });
            const claim = ticket.getPayload();
            if (!claim.email_verified) throw new Error("Email not verified");
          } catch (authErr) {
            console.warn(`[Webhook] OIDC verification failed: ${authErr.message}`);
            // Let it pass in local dev if verification fails due to local audience mismatch, 
            // but log warning. In production we would enforce this strictly.
            if (process.env.NODE_ENV === 'production') {
              res.writeHead(401, { 'Content-Type': 'text/plain' });
              return res.end('Unauthorized');
            }
          }
        } else {
           if (process.env.NODE_ENV === 'production') {
             console.warn("[Webhook] Missing Bearer token");
             res.writeHead(401, { 'Content-Type': 'text/plain' });
             return res.end('Unauthorized');
           }
        }

        // 2. Look up client
        const activeClients = await store.getActiveClients();
        const clientSummary = activeClients.find(c => c.email === emailAddress);
        
        if (!clientSummary) {
          console.log(`[Webhook] Client ${emailAddress} not found in active approved clients. Refusing to process.`);
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('OK');
          return;
        }

        const client = await store.getClient(clientSummary.id);

        if (!client || (client.status !== 'approved' && client.status !== 'hired')) {
          console.log(`[Webhook] Client ${emailAddress} status is '${client?.status}' (not approved). Refusing to process.`);
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('OK');
          return;
        }

        // 3. Process
        const authClient = new GoogleOAuthClient();
        authClient.setRefreshToken(client.refreshToken);
        await handlePubSubNotification(dataObj, client, { gmail: google.gmail({ version: 'v1', auth: authClient.getClient() }), store, cabinet, gemini });
        
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('OK');
      } catch (err) {
        console.error(`[Webhook] Error:`, err);
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Internal Server Error');
      }
    });
    return;
  }

  if (req.url === '/renew-watches' && req.method === 'GET') {
    if (!verifyWorkerApiKey(req)) {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      return res.end('Unauthorized');
    }
    try {
      const clientsToRenew = await store.getClientsForWatchRenewal();
      console.log(`[Renew-Watches] Found ${clientsToRenew.length} clients needing renewal.`);
      for (const c of clientsToRenew) {
         if (c.refreshToken && PUBSUB_TOPIC) {
           const authClient = new GoogleOAuthClient();
           authClient.setRefreshToken(c.refreshToken);
           const g = google.gmail({ version: 'v1', auth: authClient.getClient() });
           const watchRes = await g.users.watch({
             userId: 'me',
             requestBody: { labelIds: ['INBOX'], topicName: PUBSUB_TOPIC }
           });
           await store.updateWatchStatus(c.id, watchRes.data.historyId, watchRes.data.expiration);
           console.log(`[Renew-Watches] Renewed watch for ${c.id}.`);
         }
      }
      res.writeHead(200);
      res.end(`Renewed ${clientsToRenew.length} watches.`);
    } catch(err) {
      console.error(err);
      res.writeHead(500);
      res.end('Internal Server Error');
    }
    return;
  }

  if (req.url === '/') {
    if (!verifyWorkerApiKey(req)) {
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      return res.end('Unauthorized');
    }
    try {
      console.log(`[HTTP] Request received: GET /`);
      console.log(`ðŸš€ Starting scanInbox trigger for all active clients...`);
      const activeClients = await store.getActiveClients();
      for (const client of activeClients) {
        await scanInbox(client.id);
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`Scan triggered for ${activeClients.length} clients`);
    } catch (err) {
      console.error(err);
      res.writeHead(500);
      res.end('Error');
    }
    return;
  }

  // 2. Scan route (authenticated)
  if (req.url === '/scan') {
    if (!process.env.WORKER_API_KEY) {
      console.error("[Worker] WORKER_API_KEY environment variable is not set!");
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Worker configuration error');
      return;
    }

    if (!verifyWorkerApiKey(req)) {
      console.warn(`[Worker] Unauthorized scan request from ${req.socket.remoteAddress}`);
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      res.end('Unauthorized');
      return;
    }

    try {
      console.log(`ðŸš€ Starting multi-tenant scanInbox trigger...`);
      const activeClients = await store.getActiveClients();
      console.log(`ðŸ‘¥ Found ${activeClients.length} active clients to scan.`);
      
      // Process each client sequentially to avoid rate limits initially
      for (const client of activeClients) {
        try {
          await scanInbox(client.id);
        } catch (clientErr) {
          console.error(`âŒ Scan failed for client ${client.id}:`, clientErr.message);
        }
      }
      
      console.log(`âœ… Multi-tenant scan execution completed successfully.`);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`Worker completed scan for ${activeClients.length} clients`);
    } catch (err) {
      console.error(`âŒ Global scan execution failed:`, err);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`Worker scan failed: ${err.message}`);
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

if (process.env.NODE_ENV !== 'test') {
  services.getServices(); // Fail fast on invalid config (throws a ConfigError listing every problem).

  const serverInstance = server.listen(port, () => {
    console.log(`ðŸ“¡ Gmail Worker listening on port ${port}`);
  });

  const gracefulShutdown = (signal) => {
    console.log(`[Shutdown] Received ${signal}. Starting graceful shutdown...`);
    serverInstance.close(() => {
      console.log(`[Shutdown] HTTP server closed. Exiting process.`);
      process.exit(0);
    });
    // Force shutdown if in-flight requests exceed Cloud Run 10s grace period
    setTimeout(() => {
      console.error(`[Shutdown] Forced exit after 10s timeout.`);
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

export { server };

