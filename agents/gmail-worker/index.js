import { GoogleOAuthClient, GeminiClient, ClientStore, CabinetStore, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

import http from 'http';
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

// Health check server for Cloud Run
const port = process.env.PORT || 8080;
http.createServer((req, res) => {
  res.writeHead(200);
  res.end('Worker is online');
}).listen(port);

const store = new ClientStore();
const cabinet = new CabinetStore();
const gemini = new GeminiClient(); // MOVED OUTSIDE LOOP
const authClient = new GoogleOAuthClient(); // MOVED OUTSIDE LOOP

/**
 * Reconciles pending drafts by checking if they were sent or deleted.
 */
async function reconcileDrafts(gmail, store, userId, client) {
  const pending = client.pendingDrafts || [];
  if (pending.length === 0) return;

  console.log(`🔍 Reconciling ${pending.length} pending drafts for ${userId}...`);

  for (const p of pending) {
    try {
      const draft = await gmail.users.drafts.get({ userId: 'me', id: p.draftId }).catch(() => null);
      
      let isSent = false;
      let threadId = p.threadId;

      if (!draft) {
        // Draft is gone, check thread for SENT message
        const thread = await gmail.users.threads.get({ userId: 'me', id: p.threadId });
        const messages = thread.data.messages || [];
        isSent = messages.some(m => m.labelIds?.includes('SENT'));
      } else {
        // Draft still exists, but check if it has been tagged as SENT
        const labels = draft.data.message?.labelIds || [];
        if (labels.includes('SENT')) {
          isSent = true;
        }
      }

      if (!draft || isSent) {

        if (isSent) {
          console.log(`✅ SUCCESS: Draft for "${p.subject}" was sent. Thread: ${p.threadId}`);
          await store.incrementAnalytics(userId, 'draftsSent');
          await store.addActivity(userId, {
            id: `sent_${p.threadId}`,
            category: 'SUCCESS',
            description: `Draft for "${p.subject}" successfully sent.`
          });
        } else {
          console.log(`🗑️ INFO: Draft for "${p.subject}" was deleted without sending. Thread: ${p.threadId}`);
        }
        await store.deletePendingDraft(userId, p.draftId);
      }
    } catch (err) {
      console.error(`⚠️ Failed to reconcile draft ${p.draftId}:`, err.message);
    }
  }
}

async function runWorker() {
  console.log("=== Phase 3: Hardened Firestore Worker Loop ===");
  const MOCK_USER_ID = "default-user";

  while (true) {
    try {
      // 1. Update heartbeat (THE CIRCUIT BREAKER)
      try {
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Handshake Timeout (5s)")), 5000));
        await Promise.race([store.updateHeartbeat(MOCK_USER_ID), timeout]);
      } catch (e) {
        console.error(`[CRITICAL] Database Offline or Hanging: ${e.message}. Retrying in 10s...`);
        await new Promise(r => setTimeout(r, 10000));
        continue;
      }

      // 2. Fetch latest client state
      const client = await store.getClient(MOCK_USER_ID);
      if (!client) {
        console.log(`[Worker] User ${MOCK_USER_ID} not found. Waiting...`);
        await new Promise(r => setTimeout(r, 10000));
        continue;
      }

      const userId = MOCK_USER_ID;
      if (!client.refreshToken) {
        console.log(`[Worker] No refresh token for ${userId}. Skipping...`);
        await new Promise(r => setTimeout(r, 10000));
        continue;
      }

      // 3. Prepare Gmail Auth
      authClient.setRefreshToken(client.refreshToken);
      const auth = authClient.getClient();
      const gmail = google.gmail({ version: 'v1', auth });

      // 4. Reconcile drafts (Safe Loop)
      try {
        await reconcileDrafts(gmail, store, userId, client);
      } catch (err) {
        console.error(`⚠️ Reconciliation failed for ${userId}, skipping to scan:`, err.message);
      }

      // 5. Scan Recovery
      if (client.scanStatus === 'scanning') {
        console.log(`[Worker] Detected stuck scan for ${userId}. Attempting recovery...`);
        const { InboxScanner } = await import('@plaintextops/adk');
        const scanner = new InboxScanner(authClient, gemini, store, userId);
        scanner.runFullScan().catch(e => console.error(`[Worker] Scan recovery failed:`, e.message));
      }

      // 6. Fetch Inbox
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

          const msgData = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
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
          const enabledCategories = Object.entries(client.categories || {})
            .filter(([_, enabled]) => enabled)
            .map(([key]) => key.toUpperCase());

          const fullPrompt = PromptAssembler.assemble({
            userName: client.name || "The User",
            businessContext: client.businessContext,
            contact: (client.contacts || {})[toEmail],
            learnedRules: client.learnedRules || [],
            email: { sender: from, subject, body: bodyText },
            tone,
            allowedCategories: enabledCategories.join(", "),
            cabinet: client.cabinet || [],
            representationMode: client.representationMode || 'individual'
          });

          const analysis = await gemini.analyzeEmailWithContext(fullPrompt);
          console.log(`🤖 AI Analysis: Category=${analysis.category}, Confidence=${analysis.confidenceLevel}, CabinetFiles=${(client.cabinet || []).length}`);

          if (analysis.isActionable) {
            const isConfident = analysis.confidenceLevel === 'HIGH' || analysis.requirementsMet === true;
            if (enabledCategories.includes(analysis.category.toUpperCase()) && isConfident) {
              const attachments = [];
              for (const filename of (analysis.attachments || [])) {
                const fileItem = (client.cabinet || []).find(i => i.name === filename);
                if (fileItem) {
                  const fileBuffer = await cabinet.downloadFile(userId, fileItem.storageName);
                  if (fileBuffer) {
                    attachments.push({ filename, contentType: 'application/pdf', base64Data: fileBuffer.toString('base64') });
                  }
                }
              }

              const rawMessage = GmailUtils.makeEmail(toEmail, "me", subject, analysis.draftResponse, rfcMessageId, attachments);
              const draftRes = await gmail.users.drafts.create({
                userId: 'me',
                requestBody: { message: { raw: rawMessage, threadId: msg.threadId } }
              });

              await store.addProcessedMessage(userId, msg.id);
              await store.addPendingDraft(userId, {
                draftId: draftRes.data.id,
                threadId: msg.threadId,
                subject
              });
              await store.incrementAnalytics(userId, 'draftsCreated');
              await store.addActivity(userId, {
                id: `draft_${msg.threadId}_${Date.now()}`,
                category: analysis.category.toUpperCase(),
                description: `Draft created for "${subject}"`
              });

              console.log(`✅ Draft Created: ${draftRes.data.id}`);
            } else {
              // CREATE AMBER CARD
              const amberId = `amber_${msg.threadId}`;
              await store.addActivity(userId, {
                id: amberId,
                timestamp: new Date().toISOString(),
                category: analysis.category.toUpperCase(),
                type: "context_needed",
                description: `Context needed for "${subject}"`,
                missingContext: analysis.missingContext || "I need a bit more guidance on how you'd like to handle this specific lead.",
                requirements: analysis.requirements || [],
                body: bodyText,
                emailId: msg.id,
                threadId: msg.threadId,
                sender: from,
                subject,
                rfcMessageId
              });
              await store.addProcessedMessage(userId, msg.id);
              console.log(`⚠️ Amber Card Created: ${amberId}`);
            }
          } else {
            await store.addProcessedMessage(userId, msg.id);
            console.log(`⏭️ Ignored (Non-Actionable/Notification)`);
          }

          threadsHandledThisLoop.add(msg.threadId);
        }
      }

      // 7. Wait for next loop
      await new Promise(r => setTimeout(r, 10000));
    } catch (err) {
      console.error(`[Worker Loop Error]:`, err.message);
      await new Promise(r => setTimeout(r, 10000));
    }
  }
}

runWorker().catch(err => {
  console.error("CRITICAL: Worker process died:", err);
});
