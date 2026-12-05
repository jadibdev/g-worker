'use server';

import { GoogleOAuthClient, PromptAssembler, GmailUtils, ContextGuard, parseAttachment, CorrectionProcessor } from '@plaintextops/adk';
import { cookies } from 'next/headers';
import { revalidatePath, unstable_noStore as noStore } from 'next/cache';
import { gmail as gmailClient } from '@googleapis/gmail';
import path from 'path';
import fs from 'fs/promises';
import { getUserId } from '@/lib/session';
import { services } from '@/lib/services';
import { sanitizeClientForBrowser } from '../lib/sanitizeClient';

const { store, cabinet } = services;


export async function getClientData(): Promise<any> {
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

  // Never send the refresh token to the browser.
  return sanitizeClientForBrowser(client);
}

export async function getMetadata(): Promise<any> {
  const userId = await getUserId();
  if (!userId) return null;
  noStore();
  const client = await store.getClientMeta(userId) as any;
  
  if (client) {
    const lastHeartbeat = client.lastHeartbeat;
    const isWorkerLive = lastHeartbeat ? (Date.now() - new Date(lastHeartbeat).getTime() < 60000) : false;
    return sanitizeClientForBrowser({ ...client, isWorkerLive });
  }
  
  return null;
}


export async function updateWorkerStatus(active: boolean) {
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  await store.saveClient(userId, { workerActive: active });
  revalidatePath('/');
  revalidatePath('/settings');
}

export async function updateTone(tone: string) {
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  await store.saveClient(userId, { tone });
  revalidatePath('/settings');
}

export async function disconnectClient() {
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

export async function saveBusinessContext(businessContext: any) {
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  await store.saveClient(userId, { businessContext, workerActive: true });
  revalidatePath('/');
}

export async function submitContextRule(activityId: string | number, ruleText: string, fileIds: string[] = []) {
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");
  
  // 1. Generalize the new rule using Gemini (Skip if empty)
  let finalRule = ruleText;
  if (ruleText.trim()) {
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

  const activities = client.activities || [];
  const activity = activities.find((a: any) => a.id === activityId);

  // 3. Validate context completeness and intent (Transient vs Rule)
  if (activity && activity.type === 'context_needed') {
    try {
      const authClient = new GoogleOAuthClient();
      authClient.setRefreshToken(client.refreshToken);
      const gmail = gmailClient({ version: 'v1', auth: authClient.getClient() as any });
      const gemini = services.ai;
      const guard = new ContextGuard(gemini, store, cabinet);

      // 3. Validate context completeness and intent (Transient vs Rule)
      const validation = await guard.processResponse(client, activity, ruleText, fileIds);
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
        console.log(`[submitContextRule] Saved permanent rule: ${finalRule}`);
      } else {
        console.log(`[submitContextRule] Detected transient override or empty text. Not saving as rule.`);
      }

      // 5. If requirements are NOT met (and no override), update the card and stop
      const populatedCabinet = await store.getFilesFromRegistry(userId, client.cabinet || []);
      
      if (!validation.isComplete) {
        console.log(`[ContextGuard] Requirements still pending: ${validation.remaining.join(', ')}`);
        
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
            console.log(`[SmartAttach] Auto-matching requirement '${req}' to file: ${match.name}`);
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
                console.log(`[SmartAttach] Attaching file: ${fileItem.name} (${fileBuffer.length} bytes)`);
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
                console.log(`[SmartAttach] Attaching AI-selected file: ${fileItem.name}`);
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
      const fs = require('fs');
      fs.appendFileSync('error.log', new Date().toISOString() + ' - submitContextRule Error: ' + err.message + '\n' + err.stack + '\n');
      throw err;
    }
  }

  revalidatePath('/');
}

export async function submitPositiveFeedback(activityId: string | number) {
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  // Positive signals can be logged for future reinforcement training or analytics
  console.log(`[Phase 4] Positive feedback received for activity ${activityId}`);
  revalidatePath('/');
}

export async function submitCorrectionRule(activityId: string | number, ruleText: string) {
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");
  
  // 1. Fetch the activity to get context
  const activities = client.activities || [];
  const activity = activities.find((a: any) => a.id === activityId);
  
  // 2. Generalize the rule using Gemini
  let finalRule = ruleText;
  try {
    const processor = new CorrectionProcessor(services.ai);
    finalRule = await processor.generalize(ruleText, {
      category: activity?.category,
      description: activity?.description
    });
  } catch (err) {
    console.error("[submitCorrectionRule] Generalization failed, saving raw text:", err);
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

  console.log(`[Phase 4] Correction rule saved (Activity ${activityId}): ${finalRule}`);
  revalidatePath('/');
}

export async function forceProcessRecentEmail() {
  console.log("=== FORCING RECENT EMAIL PROCESS VIA DASHBOARD ===");
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");

  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");

  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = gmailClient({ version: 'v1', auth: authClient.getClient() as any });

  // 1. Fetch the most recent unread message
  const res = await gmail.users.messages.list({ userId: 'me', q: 'is:unread -label:DRAFT -label:SENT', maxResults: 1 });
  const messages = res.data.messages || [];
  
  if (messages.length === 0) {
    console.log("No unread messages found!");
    return { success: false, message: "No unread messages found." };
  }

  const emailDataRes = await gmail.users.messages.get({ userId: 'me', id: messages[0].id as string });
  const emailData = emailDataRes.data;

  // IDEMPOTENCY CHECK
  const activities = client.activities || [];
  const alreadyProcessed = activities.some((a: any) => a.threadId === emailData.threadId);
  if (alreadyProcessed) {
     console.log(`Email thread ${emailData.threadId} already processed. Skipping to avoid duplicate.`);
     return { success: false, message: "Email was already processed." };
  }

  // STRIP UNREAD LABEL
  try {
    await gmail.users.messages.modify({
      userId: 'me',
      id: emailData.id as string,
      requestBody: {
        removeLabelIds: ['UNREAD']
      }
    });
    console.log(`Stripped UNREAD label from ${emailData.id}`);
  } catch (err) {
    console.error(`Failed to remove UNREAD label:`, err);
  }

  // 2. Extract Details
  const payload = emailData.payload || {};
  const headers = payload.headers || [];
  const subject = headers.find((h: any) => h.name === 'Subject')?.value || 'No Subject';
  const from = headers.find((h: any) => h.name === 'From')?.value || 'Unknown Sender';
  const rfcMessageId = headers.find((h: any) => h.name === 'Message-ID')?.value || '';
  const fromEmail = GmailUtils.extractEmail(from);
  
  const bodyText = GmailUtils.getBodyText(payload) || emailData.snippet || "No body content available.";
  const tone = client.tone || "Professional & Warm";

  console.log(`Reading: "${subject}" from ${from}`);

  // Fetch and parse attachments (Mirroring Phase 4 Worker)
  const inboundAttachments = GmailUtils.getAttachments(payload);
  let totalExtractedLength = 0;

  for (const att of inboundAttachments) {
    if (att.size > 5 * 1024 * 1024) {
      att.extractedText = `[Attached: ${att.filename} - too large to process]`;
      att.extractionFailed = true;
      continue;
    }
    try {
      const buffer = await GmailUtils.downloadAttachment(gmail, emailData.id as string, att.attachmentId as string, att.inlineData);
      const text = await parseAttachment(buffer, att.mimeType, { ai: services.ai });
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

  // 3. AI Analysis
  const fullPrompt = PromptAssembler.assemble({
    userName: client.name || "The User",
    businessContext: client.businessContext,
    contact: (client.contacts || {})[fromEmail],
    learnedRules: client.learnedRules || [],
    email: { sender: from, subject, body: bodyText, attachments: inboundAttachments },
    tone,
    cabinet: await store.getFilesFromRegistry(userId, client.cabinet || []),
    representationMode: client.representationMode || 'individual'
  });

  console.log("🤖 Generating AI Draft...");
  const gemini = services.ai;
  const analysis = await gemini.draftEmailWithContext(fullPrompt);
  
  let action = analysis.isActionable && (analysis.confidenceLevel === 'HIGH' || analysis.requirementsMet === true) ? 'draft' : 'amber';

  const attachments: any[] = [];
  const missingAttachments: string[] = [];

  if (action === 'draft') {
    for (const uuid of (analysis.attachment_uuids || [])) {
      if (!(client.cabinet || []).includes(uuid)) {
        missingAttachments.push(`[Invalid UUID Requested: ${uuid}]`);
        continue;
      }
      const fileItem = await store.getFileFromRegistry(userId, uuid);
      if (fileItem) {
        const fileBuffer = await cabinet.downloadFile(userId, fileItem.storageName);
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
      console.log(`⚠️ Overriding to Amber Card: AI requested attachments not found in cabinet: ${missingAttachments.join(', ')}`);
      action = 'amber';
      analysis.missingContext = `I intended to attach these files but couldn't find them in the cabinet: ${missingAttachments.join(', ')}. Please upload them or provide the information.`;
      analysis.requirements = missingAttachments;
    }
  }

  if (action === 'draft') {
    // 4. Create the real draft in Gmail
    const rawMessage = GmailUtils.makeEmail(fromEmail, 'me', subject, analysis.draftResponse || "", rfcMessageId, attachments);
    const draftRes = await gmail.users.drafts.create({
      userId: 'me',
      requestBody: { message: { raw: rawMessage, threadId: emailData.threadId } }
    });
    
    // 5. Save the Activity to Firestore
    console.log("✅ Creating Draft Activity in Firestore...");
    await store.addActivity(userId, {
      id: `draft_${emailData.threadId}_${Date.now()}`,
      category: analysis.category?.toUpperCase() || 'INFO',
      description: `Draft created for "${subject}"`,
      threadId: emailData.threadId,
      draftId: draftRes.data.id,
      sender: from,
      subject,
      body: bodyText,
      draftBody: analysis.draftResponse || "No draft provided",
      rfcMessageId,
      attachments: attachments.map(a => a.filename)
    });
    revalidatePath('/');
    console.log("Done! Refreshed Dashboard.");
    return { success: true, message: `Draft generated for: ${subject}` };
  } else if (analysis.isActionable) {
    console.log("🟡 Email needs context (Amber Card).");
    await store.addActivity(userId, {
      id: `amber_${emailData.threadId}`,
      type: 'context_needed',
      category: analysis.category?.toUpperCase() || 'INFO',
      description: `Context needed for "${subject}"`,
      missingContext: analysis.missingContext || "I am missing some files or context needed to write a complete draft. Could you provide the details or upload the necessary documents below?",
      requirements: analysis.requirements || [],
      draftBody: analysis.draftResponse,
      sender: from,
      subject,
      body: bodyText,
      attachments: inboundAttachments.map((a: any) => ({
        filename: a.filename || "Unnamed File",
        extractedText: a.extractedText || null,
        extractionFailed: a.extractionFailed || false
      })),
      rfcMessageId,
      threadId: emailData.threadId
    });
    revalidatePath('/');
    console.log("Done! Refreshed Dashboard with Amber Card.");
    return { success: true, message: `Context required for: ${subject}` };
  } else {
    console.log("⚠️ Email was not actionable.");
    return { success: false, message: "Email was not actionable." };
  }
}


export async function approveAndSendDraft(activityId: string | number, updatedBody?: string) {
  const userId = await getUserId();
  if (!userId) throw new Error("Unauthorized");
  
  const client = await store.getClientWithActivities(userId) as any;
  if (!client) throw new Error("Client not found");

  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = gmailClient({ version: 'v1', auth: authClient.getClient() as any });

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
