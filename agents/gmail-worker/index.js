import { GoogleOAuthClient, GeminiClient, ClientStore, CabinetStore, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const store = new ClientStore();
const cabinet = new CabinetStore();

/**
 * Reconciles pending drafts by checking if they were sent or deleted.
 */
async function reconcileDrafts(gmail, store, userId, client) {
  const pending = client.pendingDrafts || [];
  if (pending.length === 0) return;

  console.log(`🔍 Reconciling ${pending.length} pending drafts for ${userId}...`);

  for (const p of pending) {
    try {
      try {
        await gmail.users.drafts.get({ userId: 'me', id: p.draftId });
        // Draft still exists, keep it in pending subcollection
      } catch (err) {
        const statusCode = err.code || err.status || (err.response && err.response.status);
        if (statusCode === 404) {
          // The draft is gone! Check if it was sent.
          const threadRes = await gmail.users.threads.get({ userId: 'me', id: p.threadId });
          const messages = threadRes.data.messages || [];
          const hasSent = messages.some(m => m.labelIds && m.labelIds.includes('SENT'));

          if (hasSent) {
            console.log(`✅ SUCCESS: Draft for "${p.subject}" was fulfilled/sent.`);
            await store.incrementAnalytics(userId, 'draftsSent');
            await store.logActivity(userId, {
              category: "SUCCESS",
              description: `Draft fulfilled for "${p.subject}"`
            });
          } else {
            console.log(`🗑️ INFO: Draft for "${p.subject}" was deleted without sending.`);
          }
          // Remove from pendingDrafts subcollection regardless
          await store.deletePendingDraft(userId, p.draftId);
        }
      }
    } catch (err) {
      console.error(`⚠️ Failed to reconcile draft ${p.draftId}:`, err.message);
    }
  }
}

async function runWorker() {
  console.log("=== Phase 3: Optimized Firestore Worker Loop ===");
  
  const activeClients = await store.getActiveClients();

  if (activeClients.length === 0) {
    console.log("No active clients found. Waiting...");
    return;
  }

  for (const clientMeta of activeClients) {
    const userId = clientMeta.id;
    if (!clientMeta.refreshToken) continue;
    
    console.log(`\n--- Processing Inbox for: ${userId} ---`);

    try {
      // Fetch full client data for processing (includes subcollections)
      const client = await store.getClientFull(userId);
      if (!client) continue;

      const authClient = new GoogleOAuthClient();
      authClient.setRefreshToken(client.refreshToken);
      const auth = authClient.getClient();
      
      const gmail = google.gmail({ version: 'v1', auth });
      
      // Reconcile drafts
      await reconcileDrafts(gmail, store, userId, client);

      const gemini = new GeminiClient();

      // Scan Recovery
      if (client.scanStatus === 'scanning') {
        console.log(`[Worker] Detected stuck scan for ${userId}. Attempting recovery...`);
        const { InboxScanner } = await import('@plaintextops/adk');
        const scanner = new InboxScanner(authClient, gemini, store, userId);
        scanner.runFullScan().catch(e => console.error(`[Worker] Scan recovery failed:`, e.message));
      }

      // Fetch Inbox
      const response = await gmail.users.messages.list({
        userId: 'me',
        q: 'label:INBOX -label:SENT -label:DRAFT',
        maxResults: 15,
      });

      const messages = response.data.messages || [];
      if (messages.length === 0) {
        console.log("No new emails.");
      } else {
        const threadsHandledThisLoop = new Set();

        for (const msg of messages) {
          if (threadsHandledThisLoop.has(msg.threadId)) continue;

          const processedList = client.processedMessageIds || [];
          if (processedList.includes(msg.id)) continue;

          const msgData = await gmail.users.messages.get({
            userId: 'me',
            id: msg.id,
            format: 'full',
          });

          const payload = msgData.data.payload;
          const headers = payload.headers;
          const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
          const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
          const rfcMessageId = headers.find(h => h.name === 'Message-ID')?.value || '';
          const toEmail = GmailUtils.extractEmail(from);
          
          console.log(`--------------------------------------------------`);
          console.log(`📧 Reading: "${subject}"`);
          
          const bodyText = GmailUtils.getBodyText(payload) || msgData.data.snippet || "No body content available.";
          const tone = client.tone || "Professional & Warm";
          const allowedCategories = Object.entries(client.categories || {})
            .filter(([_, enabled]) => enabled)
            .map(([key]) => key)
            .join(", ");

          const fullPrompt = PromptAssembler.assemble({
            userName: client.name || "The User",
            businessContext: client.businessContext,
            contact: (client.contacts || {})[toEmail],
            learnedRules: client.learnedRules || [],
            email: { sender: from, subject, body: bodyText },
            tone,
            allowedCategories,
            cabinet: client.cabinet || []
          });

          const analysis = await gemini.analyzeEmailWithContext(fullPrompt);
          await store.incrementAnalytics(userId, 'emailsAnalyzed');

          const catLower = (analysis.category || '').toLowerCase();
          const isCategoryAllowed = client.categories && client.categories[catLower];
          
          console.log(`🤖 AI Analysis: Category=${analysis.category}, Confidence=${analysis.confidenceLevel}, Allowed=${!!isCategoryAllowed}`);
          
          if (!analysis.isActionable) {
            console.log(`💤 Skipping: Not actionable.`);
          } else if (!isCategoryAllowed) {
            console.log(`🚫 Skipping: Category '${catLower}' is not enabled in your settings.`);
          }

          if (analysis.confidenceLevel === "LOW" && analysis.isActionable) {
            console.log(`⚠️  Low confidence or missing rules — asking user for context`);
            await store.logActivity(userId, {
              category: analysis.category.toUpperCase(),
              type: "context_needed",
              description: `Missing rules for ${analysis.category} in "${subject}"`,
              missingContext: analysis.missingContext || "Please provide rules or patterns for how to handle this type of email.",
              requirements: analysis.requirements || [],
              emailId: msg.id,
              threadId: msg.threadId,
              sender: from,
              subject: subject,
              body: bodyText
            });
            
          } else if (analysis.isActionable && !isCategoryAllowed) {
            console.log(`💡 New Actionable Category Found: ${analysis.category} — asking for approval`);
            await store.logActivity(userId, {
              category: analysis.category.toUpperCase(),
              type: "context_needed",
              description: `New category detected: "${analysis.category}"`,
              missingContext: `I found an actionable email but '${analysis.category}' isn't enabled. Should I handle this category moving forward?`,
              requirements: analysis.requirements || [],
              emailId: msg.id,
              threadId: msg.threadId,
              sender: from,
              subject: subject,
              body: bodyText
            });

          } else if (analysis.isActionable && analysis.draftResponse && isCategoryAllowed) {
            console.log(`✍️  Creating Draft Response in Gmail...`);
            
            const attachments = [];
            if (analysis.attachments && Array.isArray(analysis.attachments)) {
              for (const filename of analysis.attachments) {
                const fileRecord = (client.cabinet || []).find(f => f.name === filename);
                if (fileRecord) {
                  const fileBuffer = await cabinet.downloadFile(userId, fileRecord.storageName);
                  if (fileBuffer) {
                    attachments.push({
                      filename: fileRecord.name,
                      contentType: fileRecord.type === 'Legal' ? 'application/pdf' : 'application/octet-stream',
                      base64Data: fileBuffer.toString('base64')
                    });
                  }
                }
              }
            }

            const rawMessage = GmailUtils.makeEmail(toEmail, "me", subject, analysis.draftResponse, rfcMessageId, attachments);
            const draftRes = await gmail.users.drafts.create({
              userId: 'me',
              requestBody: { message: { raw: rawMessage, threadId: msg.threadId } }
            });
            
            console.log(`✅ Draft Created! ID: ${draftRes.data.id}`);
            await store.incrementAnalytics(userId, 'draftsCreated');
            
            // Register draft in Firestore
            await store.saveClient(userId, {
              pendingDrafts: [{
                draftId: draftRes.data.id,
                threadId: msg.threadId,
                subject: subject
              }]
            });
            
            await store.logActivity(userId, {
              category: analysis.category.toUpperCase(),
              description: `Draft created for "${subject}"`
            });

            // CLEANUP: Differential removal of context requests
            const activitiesToKill = (client.activities || []).filter(a => 
              a.type === 'context_needed' && (a.threadId === msg.threadId || a.emailId === msg.id)
            );
            for (const act of activitiesToKill) {
              await store.deleteActivity(userId, act.id);
            }
          }

          await store.recordProcessedMessage(userId, msg.id);
          threadsHandledThisLoop.add(msg.threadId);
        }
      }

      await store.updateHeartbeat(userId);
      console.log(`✅ Finished processing for ${userId}`);
    } catch (error) {
      console.error(`❌ Failed for ${userId}:`, error.message);
    }
  }
}

async function startLoop() {
  console.log("Starting Gmail Worker Loop (Optimized Poll)...");
  const poll = async () => {
    try {
      await runWorker();
    } catch (err) {
      console.error("Loop Error:", err.message);
    }
    setTimeout(poll, 30000);
  };
  poll();
}

startLoop();
