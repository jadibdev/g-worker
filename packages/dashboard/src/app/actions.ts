'use server';

import { GoogleOAuthClient, GmailUtils, ContextGuard, CorrectionProcessor } from '@g-worker/adk';
import { cookies } from 'next/headers';
import { revalidatePath, unstable_noStore as noStore } from 'next/cache';
import { gmail as gmailClient } from '@googleapis/gmail';
import { getUserId } from '@/lib/session';
import { services } from '@/lib/services';
import { assertNotDemo } from '@/lib/demoMode';
import { takeModelAction } from '@/lib/modelBudget';
import { usageFingerprint } from '@/lib/usageFingerprint';
import { contextFromForm } from '../lib/businessContext';
import { sanitizeClientForBrowser } from '../lib/sanitizeClient';

const { store, cabinet } = services;

/** What the user must type to confirm `deleteMyData`. */
const DELETE_CONFIRMATION = 'DELETE';

/** Hosted: files an Amber answer may send through the model (a scanned PDF costs one OCR call each). */
const MAX_ACTION_FILES = 3;



export async function getClientData(): Promise<any> {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) return null;
  noStore();
  
  let client;
  try {
    client = await store.getClientWithActivities(userId) as any;
  } catch (err) {
    console.error(`[actions.ts] getClientData error for ${userId}:`, err);
    return { _dbError: true };
  }
  
  if (client) {
    if (client.lastHeartbeat) {
      const lastHeartbeat = new Date(client.lastHeartbeat).getTime();
      const now = Date.now();
      
      // Strict 60-second window for 'Live' status
      const diff = now - lastHeartbeat;
      client.isWorkerLive = diff >= 0 && diff < 60000;
      
      // Debug log to terminal to verify what's happening on the server
      if (client.isWorkerLive) {
        console.log(`[Heartbeat] Worker is LIVE. Last check-in: ${diff}ms ago`);
      }
    } else {
      client.isWorkerLive = false;
    }
  }

  if (client) Object.assign(client, hostedFlags());

  // Never send the refresh token to the browser.
  return sanitizeClientForBrowser(client);
}

/** What the pages show only on the hosted site. Home reads the full client, Settings and Cabinet the metadata, so both carry them. */
function hostedFlags() {
  return {
    allowanceEnforced: Boolean(services.config?.allowance?.enforce),
    keepsUsageFingerprint: Boolean(services.config?.openSignup),
  };
}

export async function getMetadata(): Promise<any> {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) return null;
  noStore();
  const client = await store.getClientMeta(userId) as any;
  
  if (client) {
    const lastHeartbeat = client.lastHeartbeat;
    const isWorkerLive = lastHeartbeat ? (Date.now() - new Date(lastHeartbeat).getTime() < 60000) : false;
    return sanitizeClientForBrowser({ ...client, isWorkerLive, ...hostedFlags() });
  }
  
  return null;
}


export async function updateWorkerStatus(active: boolean) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  await store.saveClient(userId, { workerActive: active });
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function updateTone(tone: string) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  await store.saveClient(userId, { tone });
  revalidatePath('/settings');
}

/** Hosted: whether G-worker marks the emails it handled as read. Any answer also ends the one-time offer. */
export async function setMarkAsRead(on: boolean) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  await store.saveClient(userId, { markAsRead: on, markReadOfferDismissed: true });
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function disconnectClient() {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) return;
  // Soft sign-out: clear auth and status, but PRESERVE context and rules.
  await store.saveClient(userId, { 
    refreshToken: null, 
    email: null,
    agentActive: false,
    scanStatus: null
  });
  
  const cookieStore = await cookies();
  cookieStore.delete('__session');
  
  revalidatePath('/');
  revalidatePath('/settings');
}

/**
 * "Delete my data": revokes the Google grant, deletes every byte stored for
 * the user (Cabinet files and email attachments), then deletes the account row (which takes its activity, draft
 * metadata, message leases, contacts, Cabinet registry, business context and
 * encrypted Gmail tokens with it; hosted keeps only the usage counts under an
 * email fingerprint), and signs the user out. The caller must
 * pass the word DELETE, the server-side half of the confirmation step.
 * A failure before the row is deleted leaves the account in place, so the
 * user can try again; revoking an already revoked grant is harmless.
 */
export async function deleteMyData(confirmation: string) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  if (confirmation !== DELETE_CONFIRMATION) throw new Error(`Type ${DELETE_CONFIRMATION} to confirm.`);

  const client = await store.getClientFull(userId) as any;
  if (client) {
    if (client.refreshToken) {
      const authClient = new GoogleOAuthClient(services.config?.google);
      await authClient.revokeToken(client.refreshToken); // logs and carries on if Google refuses
    }
    const removed = await cabinet.deleteAllFiles(userId);
    if (removed.error) throw new Error(`Could not delete the stored files: ${removed.error}`);
    const { openSignup, usageFingerprintKey } = services.config ?? {};
    await store.deleteClient(userId, openSignup ? { keepUsageAs: usageFingerprint(usageFingerprintKey!, userId) } : {});
  }

  const cookieStore = await cookies();
  cookieStore.delete('__session');
  revalidatePath('/');
  revalidatePath('/settings');
}

/** What the user corrected or added in Settings. It replaces what the inbox scan learned. */
export async function saveBusinessContext(form: Partial<Record<string, unknown>>) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  await store.saveClient(userId, { businessContext: contextFromForm(form) });
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function submitContextRule(activityId: string | number, ruleText: string, fileIds: string[] = []) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");
  
  const activities = client.activities || [];
  const activity = activities.find((a: any) => a.id === activityId);

  // Hosted: one unit of the re-draft budget covers this action's model calls
  // (the rule generalization, the validation and re-draft, OCR of up to
  // MAX_ACTION_FILES files). Out of budget: no model call; a re-draft can't
  // run, so refuse before changing anything.
  const usesModel = Boolean(ruleText.trim()) || activity?.type === 'context_needed';
  const modelAllowed = !usesModel || (await takeModelAction(userId));
  if (!modelAllowed && activity?.type === 'context_needed') {
    throw new Error('This account has used all of its re-drafts.');
  }

  // 1. Generalize the new rule using Gemini (Skip if empty)
  let finalRule = ruleText;
  if (ruleText.trim() && modelAllowed) {
    try {
      const processor = new CorrectionProcessor(services.ai);
      finalRule = await processor.generalize(ruleText, {
        type: 'context_provision',
        description: `User provided missing context for activity ${activityId}`
      });
    } catch (err) {
      console.error("[submitContextRule] Generalization failed, saving raw text:", err);
    }
  }

  // 3. Validate context completeness and intent (Transient vs Rule)
  if (activity && activity.type === 'context_needed') {
    try {
      const authClient = new GoogleOAuthClient();
      authClient.setRefreshToken(client.refreshToken);
      const gmail = gmailClient({ version: 'v1', auth: authClient.getClient() });
      const gemini = services.ai;
      const guard = new ContextGuard(gemini, store, cabinet);

      // 3. Validate context completeness and intent (Transient vs Rule)
      const validation = await guard.processResponse(
        client,
        activity,
        ruleText,
        services.config?.allowance?.enforce ? fileIds.slice(0, MAX_ACTION_FILES) : fileIds,
      );
      const analysis = validation.analysis;

      // 4. Save as a PERMANENT rule only if the AI says it's not a one-time override
      if (!validation.isTransient && finalRule.trim()) {
        const learnedRules = client.learnedRules || [];
        learnedRules.push({
          id: `rule_${Date.now()}`,
          rule: finalRule,
          createdAt: new Date().toISOString(),
          source: "user_amber_card_response"
        });
        await store.saveClient(userId, { learnedRules });
        console.log(`[submitContextRule] Saved a permanent rule`);
      } else {
        console.log(`[submitContextRule] Detected transient override or empty text. Not saving as rule.`);
      }

      // 5. If requirements are NOT met (and no override), update the card and stop
      const populatedCabinet = await store.getFilesFromRegistry(userId, client.cabinet || []);
      
      if (!validation.isComplete) {
        console.log(`[ContextGuard] ${validation.remaining.length} requirement(s) still pending`);
        
        const fileNames = fileIds.map(id => {
          const file = populatedCabinet.find((c: any) => c.id === id);
          return file ? file.name : null;
        }).filter(Boolean);
        
        let historyEntry = ruleText.trim();
        if (fileNames.length > 0) {
           const fileText = `Attached files: ${fileNames.join(', ')}`;
           historyEntry = historyEntry ? `${historyEntry} (${fileText})` : fileText;
        }

        const updatedContextHistory = [...(activity.contextHistory || []), historyEntry].filter(Boolean);

        // OPTIMIZED: Update only the target activity document
        await store.addActivity(userId, {
          ...activity,
          contextHistory: updatedContextHistory,
          missingContext: validation.analysis.missingContext || analysis.missingContext,
          requirements: validation.remaining,
          draftBody: validation.analysis.draftResponse || analysis.draftResponse || activity.draftBody
        });
        
        revalidatePath('/');
        return;
      }

      // 6. If complete or overridden, proceed to draft IMMEDIATELY
      if (analysis.draftResponse) {
        const attachments = [];
        
        // --- SMART AUTO-ATTACHMENT LOGIC ---
        // Automatically find files in the Cabinet that match the AI's requirements (e.g. 'Resume', 'NDA')
        const autoFileIds: string[] = [];
        const pendingReqs = activity.requirements || [];
        
        for (const req of pendingReqs) {
          const match = populatedCabinet.find((f: any) => 
            f.name.toLowerCase().includes(req.toLowerCase()) || 
            f.type.toLowerCase().includes(req.toLowerCase())
          );
          if (match) {
            console.log(`[SmartAttach] Matched a requirement to file ${match.id}`);
            autoFileIds.push(match.id);
          }
        }

        // Merge manually selected fileIds with auto-matched ones
        const allFileIds = Array.from(new Set([...fileIds, ...autoFileIds]));

        for (const fId of allFileIds) {
          const fileItem = populatedCabinet.find((i: any) => i.id === fId);
          if (fileItem) {
            try {
              const fileBuffer = await cabinet.downloadFile(userId, fileItem.storageName);
              if (fileBuffer) {
                console.log(`[SmartAttach] Attaching a file (${fileBuffer.length} bytes)`);
                attachments.push({
                  filename: fileItem.name,
                  contentType: GmailUtils.getMimeType(fileItem.name), 
                  base64Data: fileBuffer.toString('base64')
                });
              }
            } catch (err: any) {
              console.error(`[submitContextRule] Attachment failed:`, err.message);
            }
          }
        }

        // --- NEW: AI-DETECTED ATTACHMENTS ---
        const aiAttachments = analysis.attachment_uuids || [];
        for (const uuid of aiAttachments) {
          if (!(client.cabinet || []).includes(uuid)) {
            console.error(`[submitContextRule] AI requested invalid UUID: ${uuid}`);
            throw new Error(`AI requested an attachment not found in your cabinet.`);
          }
          
          const fileItem = await store.getFileFromRegistry(userId, uuid);
          
          if (fileItem) {
            if (attachments.some(a => a.filename === fileItem.name)) continue;
            try {
              const fileBuffer = await cabinet.downloadFile(userId, fileItem.storageName);
              if (fileBuffer) {
                console.log(`[SmartAttach] Attaching an AI-selected file`);
                attachments.push({
                  filename: fileItem.name,
                  contentType: GmailUtils.getMimeType(fileItem.name),
                  base64Data: fileBuffer.toString('base64')
                });
              }
            } catch (err: any) {
              console.error(`[submitContextRule] AI Attachment failed:`, err.message);
              throw new Error(`Failed to attach ${fileItem.name}`);
            }
          } else {
            console.error(`[submitContextRule] AI requested missing attachment metadata: ${uuid}`);
            throw new Error(`AI requested an attachment whose metadata is missing.`);
          }
        }

        const rawMessage = GmailUtils.makeEmail(
          GmailUtils.extractEmail(activity.sender), 
          "me", 
          activity.subject, 
          analysis.draftResponse, 
          activity.rfcMessageId || "",
          attachments
        );

        const draftRes = await gmail.users.drafts.create({
          userId: 'me',
          requestBody: {
            message: {
              raw: rawMessage,
              threadId: activity.threadId
            }
          }
        });

        // OPTIMIZED: Differential subcollection updates
        await store.addPendingDraft(userId, {
          draftId: draftRes.data.id,
          threadId: activity.threadId,
          subject: activity.subject
        });

        // 7. Success Cleanup: Delete the Amber Card and mark thread as DRAFTED
        const draftedThreads = client.draftedThreads || [];
        if (!draftedThreads.includes(activity.threadId)) {
          draftedThreads.push(activity.threadId);
        }
        await store.saveClient(userId, { 
          draftedThreads: draftedThreads.slice(-100)
        });

        await store.incrementAnalytics(userId, 'draftsCreated');

        // Delete the Amber Card and log success activity
        await store.deleteActivity(userId, activityId);
        await store.addActivity(userId, {
          id: `draft_${activity.threadId}_${Date.now()}`,
          category: activity.category,
          description: `Draft created for "${activity.subject}" (Context applied)`,
          threadId: activity.threadId,
          draftId: draftRes.data.id,
          sender: activity.sender,
          subject: activity.subject,
          body: activity.body,
          draftBody: analysis.draftResponse,
          rfcMessageId: activity.rfcMessageId,
          attachments: attachments.map(a => a.filename)
        });
        
      }
    } catch (err: any) {
      console.error("[submitContextRule] Evaluation failed:", err);
      throw err;
    }
  }

  revalidatePath('/');
}

export async function submitPositiveFeedback(activityId: string | number) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  // Positive signals can be logged for future reinforcement training or analytics
  console.log(`[Phase 4] Positive feedback received for activity ${activityId}`);
  revalidatePath('/');
}

export async function submitCorrectionRule(activityId: string | number, ruleText: string) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");
  
  // 1. Fetch the activity to get context
  const activities = client.activities || [];
  const activity = activities.find((a: any) => a.id === activityId);
  
  // 2. Generalize the rule using Gemini. Hosted and out of re-drafts: save the
  // user's own words, no model call.
  let finalRule = ruleText;
  if (await takeModelAction(userId)) {
    try {
      const processor = new CorrectionProcessor(services.ai);
      finalRule = await processor.generalize(ruleText, {
        category: activity?.category,
        description: activity?.description
      });
    } catch (err) {
      console.error("[submitCorrectionRule] Generalization failed, saving raw text:", err);
    }
  }

  // 3. Save the new rule
  const learnedRules = client.learnedRules || [];
  const newRule = {
    id: `correction_${Date.now()}`,
    createdAt: new Date().toISOString(),
    rule: finalRule,
    source: "correction_loop"
  };
  learnedRules.push(newRule);
  await store.saveClient(userId, { learnedRules });

  console.log(`[Phase 4] Correction rule saved (Activity ${activityId})`);
  revalidatePath('/');
}

export async function approveAndSendDraft(activityId: string | number, updatedBody?: string) {
  assertNotDemo('this server action');
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  
  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");

  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = gmailClient({ version: 'v1', auth: authClient.getClient() });

  const activities = client.activities || [];
  const activity = activities.find((a: any) => a.id === activityId);

  if (activity && activity.draftId) {
     if (updatedBody) {
        const emailAttachments: any[] = [];
        const populatedCabinet = await store.getFilesFromRegistry(userId, client.cabinet || []);
        for (const filename of (activity.attachments || [])) {
          const fileItem = populatedCabinet.find((i: any) => i.name === filename);
          if (fileItem) {
            const fileBuffer = await cabinet.downloadFile(userId, fileItem.storageName);
            if (fileBuffer) {
              emailAttachments.push({
                filename: fileItem.name,
                contentType: GmailUtils.getMimeType(fileItem.name),
                base64Data: fileBuffer.toString('base64')
              });
            }
          }
        }
        
        const rawMessage = GmailUtils.makeEmail(activity.sender, 'me', activity.subject, updatedBody, activity.rfcMessageId, emailAttachments);
        await gmail.users.drafts.update({
          userId: 'me', id: activity.draftId, requestBody: { message: { raw: rawMessage, threadId: activity.threadId } }
        });
     }
     
     await gmail.users.drafts.send({
        userId: 'me',
        requestBody: { id: activity.draftId }
     });
     
     await store.incrementAnalytics(userId, 'draftsSent');
     await store.addActivity(userId, {
       ...activity,
       type: 'sent',
       status: 'sent',
       description: `Draft sent for "${activity.subject}"`,
       draftBody: updatedBody || activity.draftBody,
       sentAt: new Date().toISOString()
     });
     revalidatePath('/');
  }
}
