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
      const draft = await gmail.users.drafts.get({ userId: 'me', id: p.draftId }).catch(() => null);
      
      if (!draft) {
        const thread = await gmail.users.threads.get({ userId: 'me', id: p.threadId });
        const messages = thread.data.messages || [];
        const isSent = messages.some(m => m.labelIds.includes('SENT'));

        if (isSent) {
          console.log(`✅ SUCCESS: Draft for "${p.subject}" was sent.`);
          await store.incrementAnalytics(userId, 'emailsSent');
        } else {
          console.log(`🗑️ INFO: Draft for "${p.subject}" was deleted without sending.`);
        }
        await store.deletePendingDraft(userId, p.draftId);
      }
    } catch (err) {
      console.error(`⚠️ Failed to reconcile draft ${p.draftId}:`, err.message);
    }
  }
}

async function runWorker() {
  console.log("=== Phase 3: Optimized Firestore Worker Loop ===");
  const MOCK_USER_ID = "default-user";

  while (true) {
    try {
      // 1. Update heartbeat
      await store.updateHeartbeat(MOCK_USER_ID);

      // 2. Direct fetch for the default-user to bypass query timeouts
      const client = await store.getClientFull(MOCK_USER_ID);
      
      if (!client || !client.workerActive) {
        console.log(`[Worker] Client ${MOCK_USER_ID} is not active or not found. Waiting 10s...`);
        await new Promise(r => setTimeout(r, 10000));
        continue;
      }

      const userId = MOCK_USER_ID;
      if (!client.refreshToken) {
        console.log(`[Worker] No refresh token for ${userId}. Skipping...`);
        await new Promise(r => setTimeout(r, 10000));
        continue;
      }

      const authClient = new GoogleOAuthClient();
      authClient.setRefreshToken(client.refreshToken);
      const auth = authClient.getClient();
      const gmail = google.gmail({ version: 'v1', auth });
      const gemini = new GeminiClient();

      // 3. Reconcile drafts (TEMPORARILY BYPASSED TO BREAK LOOP)
      // try {
      //   await reconcileDrafts(gmail, store, userId, client);
      // } catch (err) {
      //   console.error(`⚠️ Reconciliation failed for ${userId}, skipping to scan:`, err.message);
      // }

      // 4. Scan Recovery
      if (client.scanStatus === 'scanning') {
        console.log(`[Worker] Detected stuck scan for ${userId}. Attempting recovery...`);
        const { InboxScanner } = await import('@plaintextops/adk');
        const scanner = new InboxScanner(authClient, gemini, store, userId);
        scanner.runFullScan().catch(e => console.error(`[Worker] Scan recovery failed:`, e.message));
      }

      // 5. Fetch Inbox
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
            cabinet: client.cabinet || []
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

              await store.incrementAnalytics(userId, 'draftsCreated');
              await store.logActivity(userId, {
                id: Date.now(),
                category: analysis.category.toUpperCase(),
                description: `Draft created for "${subject}"`,
                draftId: draftRes.data.id,
                threadId: msg.threadId
              });
              console.log(`✍️ Draft created for "${subject}"`);
            } else {
              // Check if this thread has already been drafted to avoid ghost cards
              const draftedThreads = client.draftedThreads || [];
              if (draftedThreads.includes(msg.threadId)) {
                console.log(`✅ Thread ${msg.threadId} already has a draft. Skipping.`);
                continue;
              }

              // Check if an Amber Card already exists for this thread
              const existingActivity = (client.activities || []).find(a => a.threadId === msg.threadId && a.type === "context_needed");
              
              if (existingActivity) {
                console.log(`⏳ Amber Card already active for thread ${msg.threadId}. Respecting user flow.`);
                continue;
              }

              console.log(`💡 New Actionable Category Found: ${analysis.category} — asking for approval`);
              await store.logActivity(userId, {
                id: `amber_${msg.threadId}`, // Deterministic ID to prevent duplicates
                category: analysis.category.toUpperCase(),
                type: "context_needed",
                description: `Context needed for "${subject}"`,
                missingContext: analysis.missingContext || "I need a bit more guidance on how you'd like to handle this specific lead.",
                requirements: analysis.requirements || [],
                emailId: msg.id,
                threadId: msg.threadId,
                sender: from,
                subject: subject,
                body: bodyText
              });
            }
          }

          await store.recordProcessedMessage(userId, msg.id);
          threadsHandledThisLoop.add(msg.threadId);
          console.log(`✅ Finished processing: "${subject}"`);
        }
      }
    } catch (err) {
      console.error(`[Worker Error]:`, err.message);
    }

    await new Promise(r => setTimeout(r, 10000));
  }
}

runWorker().catch(e => console.error("FATAL ERROR:", e));
