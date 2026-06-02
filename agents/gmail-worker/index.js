import { GoogleOAuthClient, GeminiClient, ClientStore, CabinetStore, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

import http from 'http';
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const port = process.env.PORT || 8080;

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

/**
 * Standalone async function to perform the scan inbox operations.
 * Fulfills a modular architecture suitable for Cloud Scheduler (HTTP triggers)
 * and future Pub/Sub webhook triggers.
 */
function getMimeType(filename) {
  const ext = filename.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'pdf': return 'application/pdf';
    case 'doc': return 'application/msword';
    case 'docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'txt': return 'text/plain';
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    default: return 'application/octet-stream';
  }
}

export async function scanInbox(userId = "default-user") {
  console.log(`=== Starting inbox scan for user: ${userId} ===`);

  // 1. Update heartbeat (THE CIRCUIT BREAKER)
  try {
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Handshake Timeout (5s)")), 5000));
    await Promise.race([store.updateHeartbeat(userId), timeout]);
  } catch (e) {
    console.error(`[CRITICAL] Database Offline or Hanging: ${e.message}`);
    throw e;
  }

  // 2. Fetch latest client state
  const client = await store.getClient(userId);
  if (!client) {
    console.log(`[Worker] User ${userId} not found.`);
    return;
  }

  if (!client.refreshToken) {
    console.log(`[Worker] No refresh token for ${userId}. Skipping...`);
    return;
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
    // Await recovery so Cloud Run doesn't freeze the CPU mid-recovery
    await scanner.runFullScan().catch(e => console.error(`[Worker] Scan recovery failed:`, e.message));
  }

  // 6. Fetch Inbox
  const response = await gmail.users.messages.list({
    userId: 'me',
    q: 'label:INBOX -label:SENT -label:DRAFT',
    maxResults: 100,
  });

  const messages = response.data.messages || [];
  if (messages.length === 0) {
    console.log("No new emails.");
    return;
  }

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
    const defaultCategories = {
      lead: true,
      support: true,
      inquiry: true,
      newsletter: false,
      internal: false,
      spam: false
    };
    const clientCategories = (client.categories && Object.keys(client.categories).length > 0)
      ? client.categories
      : defaultCategories;

    const enabledCategories = Object.entries(clientCategories)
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
              attachments.push({ filename, contentType: getMimeType(filename), base64Data: fileBuffer.toString('base64') });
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
        
        let missingContextMessage = analysis.missingContext;
        const categoryUpper = analysis.category.toUpperCase();
        const isCategoryEnabled = enabledCategories.includes(categoryUpper);

        if (!isCategoryEnabled) {
          if (categoryUpper === 'INTERNAL') {
            missingContextMessage = "This looks like an internal email. Would you like me to draft a reply for this?";
          } else if (categoryUpper === 'NEWSLETTER') {
            missingContextMessage = "This looks like a newsletter or announcement. Would you like me to draft a reply?";
          } else if (categoryUpper === 'SPAM') {
            missingContextMessage = "This looks like a spam email. Would you like me to draft a reply?";
          } else {
            missingContextMessage = `This looks like a ${analysis.category.toLowerCase()} email. Would you like me to draft a reply?`;
          }
        } else {
          if (!missingContextMessage || missingContextMessage === "null") {
            missingContextMessage = "I am missing some files or context needed to write a complete draft. Could you provide the details or upload the necessary documents below?";
          }
        }

        await store.addActivity(userId, {
          id: amberId,
          timestamp: new Date().toISOString(),
          category: categoryUpper,
          type: "context_needed",
          description: `Context needed for "${subject}"`,
          missingContext: missingContextMessage,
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

// HTTP Server trigger for Cloud Scheduler and future webhook integrations
http.createServer(async (req, res) => {
  console.log(`📥 [HTTP] Request received: ${req.method} ${req.url}`);

  // 1. Health check route (unauthenticated for Cloud Run)
  if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  if (req.url === '/webhook') {
    // Modular placeholder for future Pub/Sub webhook integration
    res.writeHead(501, { 'Content-Type': 'text/plain' });
    res.end('Webhook integration not yet implemented');
    return;
  }

  // 2. Scan route (authenticated)
  if (req.url === '/scan') {
    const apiKey = req.headers['x-api-key'] || req.headers['authorization'];
    const expectedKey = process.env.WORKER_API_KEY;
    
    if (!expectedKey) {
      console.error("[Worker] WORKER_API_KEY environment variable is not set!");
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Worker configuration error');
      return;
    }

    if (apiKey !== expectedKey) {
      console.warn(`[Worker] Unauthorized scan request from ${req.socket.remoteAddress}`);
      res.writeHead(401, { 'Content-Type': 'text/plain' });
      res.end('Unauthorized');
      return;
    }

    try {
      console.log(`🚀 Starting multi-tenant scanInbox trigger...`);
      const activeClients = await store.getActiveClients();
      console.log(`👥 Found ${activeClients.length} active clients to scan.`);
      
      // Process each client sequentially to avoid rate limits initially
      for (const client of activeClients) {
        try {
          await scanInbox(client.id);
        } catch (clientErr) {
          console.error(`❌ Scan failed for client ${client.id}:`, clientErr.message);
        }
      }
      
      console.log(`✅ Multi-tenant scan execution completed successfully.`);
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`Worker completed scan for ${activeClients.length} clients`);
    } catch (err) {
      console.error(`❌ Global scan execution failed:`, err);
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`Worker scan failed: ${err.message}`);
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
}).listen(port, () => {
  console.log(`📡 Gmail Worker listening on port ${port}`);
});
