import { GoogleOAuthClient, GeminiClient, ClientStore, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function reconcileDrafts(gmail, store, userId, client) {
  const pending = client.pendingDrafts || [];
  if (pending.length === 0) return;

  console.log(`🔍 Reconciling ${pending.length} pending drafts for ${userId}...`);
  const stillPending = [];
  let sentCount = 0;

  for (const p of pending) {
    try {
      // 1. If the draft still exists, it's definitely still pending.
      try {
        await gmail.users.drafts.get({ userId: 'me', id: p.draftId });
        stillPending.push(p);
        continue; 
      } catch (err) {
        const statusCode = err.code || err.status || (err.response && err.response.status);
        if (statusCode === 404) {
          // The draft is gone! Let's check if it was sent or just deleted.
          const threadRes = await gmail.users.threads.get({ userId: 'me', id: p.threadId });
          const messages = threadRes.data.messages || [];
          const hasSent = messages.some(m => m.labelIds && m.labelIds.includes('SENT'));

          if (hasSent) {
            console.log(`✅ SUCCESS: Draft for "${p.subject}" was fulfilled/sent.`);
            sentCount++;
            await store.incrementAnalytics(userId, 'draftsSent');
            await store.logActivity(userId, {
              category: "SUCCESS",
              description: `Draft fulfilled for "${p.subject}"`
            });
          } else {
            console.log(`🗑️ INFO: Draft for "${p.subject}" was deleted without sending.`);
          }
        } else {
          // Some other error, keep it in pending to try again
          stillPending.push(p);
        }
      }
    } catch (err) {
      console.error(`⚠️ Failed to check thread ${p.threadId}:`, err.message);
      stillPending.push(p);
    }
  }
  
  if (sentCount > 0 || stillPending.length !== pending.length) {
    await store.saveClient(userId, { pendingDrafts: stillPending });
  }
}

async function runWorker() {
  console.log("=== Phase 2: Multi-Tenant Worker Loop ===");
  
  const store = new ClientStore();
  const clientEntries = Object.entries(await store._readData());

  if (clientEntries.length === 0) {
    console.log("No clients found in store. Waiting...");
    return;
  }

  for (const [userId, client] of clientEntries) {
    if (!client.refreshToken) continue;
    
    console.log(`\n--- Processing Inbox for: ${userId} ---`);
    
    if (!client.workerActive) {
      console.log(`Worker is paused for ${userId}. Skipping.`);
      continue;
    }

    try {
      const authClient = new GoogleOAuthClient();
      authClient.setRefreshToken(client.refreshToken);
      const auth = authClient.getClient();
      
      const gmail = google.gmail({ version: 'v1', auth });
      
      // NEW: Reconcile any drafts that were created in previous loops
      await reconcileDrafts(gmail, store, userId, client);

      const gemini = new GeminiClient();

      // NEW: Scan Recovery - If we are stuck in 'scanning' state, try to complete it
      if (client.scanStatus === 'scanning') {
        console.log(`[Worker] Detected stuck scan for ${userId}. Attempting recovery...`);
        const { InboxScanner } = await import('../../packages/adk/src/context/inboxScanner.js');
        const scanner = new InboxScanner(authClient, gemini, store, userId);
        // Run in background so we don't block the main loop
        scanner.runFullScan().catch(e => console.error(`[Worker] Scan recovery failed:`, e.message));
      }

      // NEW: Only scan for INBOX mail, exclude sent and drafts
      const response = await gmail.users.messages.list({
        userId: 'me',
        q: 'label:INBOX -label:SENT -label:DRAFT',
        maxResults: 15,
      });

      const messages = response.data.messages || [];
      if (messages.length === 0) {
        console.log("No new emails.");
        continue;
      }

      // Track threads already handled in this specific loop iteration
      const threadsHandledThisLoop = new Set();

      for (const msg of messages) {
        if (threadsHandledThisLoop.has(msg.threadId)) {
          console.log(`Skipping message in already handled thread: ${msg.threadId}`);
          continue;
        }

        const processedList = client.processedMessageIds || [];
        if (processedList.includes(msg.id)) {
          console.log(`Skipping already processed message: ${msg.id}`);
          continue;
        }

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

        console.log(`🤖 Passing to Gemini for analysis (Tone: ${tone})...`);
        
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
        console.log(`[Debug] Gemini Analysis for ${msg.id}:`, JSON.stringify(analysis, null, 2));

        await store.incrementAnalytics(userId, 'emailsAnalyzed');

        const catLower = (analysis.category || '').toLowerCase();
        const isCategoryAllowed = client.categories && client.categories[catLower];
        
        console.log(`[Debug] Category: ${catLower} | Allowed: ${isCategoryAllowed} | Confidence: ${analysis.confidenceLevel}`);

        if (analysis.confidenceLevel === "LOW" && analysis.isActionable && isCategoryAllowed) {
          console.log(`⚠️  Low confidence — asking user for context`);
          
          await store.logActivity(userId, {
            category: analysis.category.toUpperCase(),
            type: "context_needed",
            description: `Context needed for "${subject}"`,
            missingContext: analysis.missingContext,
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
              const fileRecords = (client.cabinet || []).filter(f => f.name === filename);
              let filePath = null;
              let foundRecord = null;

              for (const record of fileRecords) {
                const potentialPath = path.resolve(process.cwd(), `../../packages/dashboard/data/cabinet/${userId}/${record.storageName}`);
                if (fs.existsSync(potentialPath)) {
                  filePath = potentialPath;
                  foundRecord = record;
                  break; 
                }
              }

              if (foundRecord && filePath) {
                console.log(`📎 Attaching file: ${filename}`);
                attachments.push({
                  filename: foundRecord.name,
                  contentType: foundRecord.type === 'Legal' ? 'application/pdf' : 'application/octet-stream',
                  base64Data: fs.readFileSync(filePath).toString('base64')
                });
              } else {
                console.warn(`⚠️ Attachment not found on disk for any record of: ${filename}`);
              }
            }
          }

          const rawMessage = GmailUtils.makeEmail(toEmail, "me", subject, analysis.draftResponse, rfcMessageId, attachments);
          
          const draftRes = await gmail.users.drafts.create({
            userId: 'me',
            requestBody: {
              message: {
                raw: rawMessage,
                threadId: msg.threadId
              }
            }
          });
          console.log(`✅ Draft Created in thread! ID: ${draftRes.data.id}`);
          
          await store.incrementAnalytics(userId, 'draftsCreated');
          
          // NEW: Track this draft for future reconciliation
          const currentClient = await store.getClient(userId);
          const pending = currentClient.pendingDrafts || [];
          pending.push({
            draftId: draftRes.data.id,
            threadId: msg.threadId,
            subject: subject
          });
          
          await store.logActivity(userId, {
            category: analysis.category.toUpperCase(),
            description: `Draft created for "${subject}"`
          });

          // CLEANUP: Remove any pending context requests for this thread/message
          const cleanedActivities = (currentClient.activities || []).filter(a => 
            !(a.type === 'context_needed' && (a.threadId === msg.threadId || a.emailId === msg.id))
          );
          
          await store.saveClient(userId, { 
            activities: cleanedActivities,
            pendingDrafts: pending 
          });
        }

        await store.recordProcessedMessage(userId, msg.id);
        threadsHandledThisLoop.add(msg.threadId);
      }

      // Heartbeat: Update the client's timestamp even if no work was done
      await store.updateHeartbeat(userId);
      console.log(`✅ Finished processing for ${userId}`);
    } catch (error) {
      console.error(`❌ Failed for ${userId}:`, error.message);
    }
  }
}

async function startLoop() {
  console.log("Starting Gmail Worker Loop (Sequential Sequential Poll)...");
  
  const poll = async () => {
    try {
      await runWorker();
    } catch (err) {
      console.error("Loop Error:", err.message);
    }
    // Wait 30s AFTER the last loop finished
    setTimeout(poll, 30000);
  };

  poll();
}

startLoop();
