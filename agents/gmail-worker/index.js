import { GoogleOAuthClient, GeminiClient, ClientStore, CabinetStore, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';
import http from 'http';

import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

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
 * Decides the action for a given email analysis and configuration.
 * @param {object} analysis - The AI analysis result.
 * @param {string[]} enabledCategories - List of uppercase enabled categories.
 * @returns {'draft' | 'amber' | 'ignore'}
 */
export function decideAction(analysis, enabledCategories) {
  if (!analysis || !analysis.isActionable) {
    return 'ignore';
  }
  const isConfident = analysis.confidenceLevel === 'HIGH' || analysis.requirementsMet === true;
  const categoryUpper = (analysis.category || '').toUpperCase();
  if (enabledCategories.includes(categoryUpper) && isConfident) {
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
  if (!deps.gmail && client.refreshToken) {
    authClient.setRefreshToken(client.refreshToken);
  }
  const g = deps.gmail || google.gmail({ version: 'v1', auth: authClient.getClient() });
  const s = deps.store || store;
  const c = deps.cabinet || cabinet;
  const gem = deps.gemini || gemini;

  const payload = emailData.payload || {};
  const headers = payload.headers || [];
  const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
  const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
  const rfcMessageId = headers.find(h => h.name === 'Message-ID')?.value || '';
  const toEmail = GmailUtils.extractEmail(from);
  
  console.log(`--------------------------------------------------`);
  console.log(`📧 Reading: "${subject}"`);
  
  const bodyText = GmailUtils.getBodyText(payload) || emailData.snippet || "No body content available.";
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

  const analysis = await gem.analyzeEmailWithContext(fullPrompt);
  console.log(`🤖 AI Analysis: Category=${analysis.category}, Confidence=${analysis.confidenceLevel}, CabinetFiles=${(client.cabinet || []).length}`);

  const action = decideAction(analysis, enabledCategories);

  if (action === 'draft') {
    const attachments = [];
    for (const filename of (analysis.attachments || [])) {
      const fileItem = (client.cabinet || []).find(i => i.name === filename);
      if (fileItem) {
        const fileBuffer = await c.downloadFile(userId, fileItem.storageName);
        if (fileBuffer) {
          attachments.push({ filename, contentType: GmailUtils.getMimeType(filename), base64Data: fileBuffer.toString('base64') });
        }
      }
    }

    const rawMessage = GmailUtils.makeEmail(toEmail, "me", subject, analysis.draftResponse, rfcMessageId, attachments);
    const draftRes = await g.users.drafts.create({
      userId: 'me',
      requestBody: { message: { raw: rawMessage, threadId: emailData.threadId } }
    });

    await s.addProcessedMessage(userId, emailData.id);
    await s.addPendingDraft(userId, {
      draftId: draftRes.data.id,
      threadId: emailData.threadId,
      subject
    });
    await s.incrementAnalytics(userId, 'draftsCreated');
    await s.addActivity(userId, {
      id: `draft_${emailData.threadId}_${Date.now()}`,
      category: analysis.category.toUpperCase(),
      description: `Draft created for "${subject}"`
    });

    console.log(`✅ Draft Created: ${draftRes.data.id}`);
  } else if (action === 'amber') {
    // CREATE AMBER CARD
    const amberId = `amber_${emailData.threadId}`;
    
    let missingContextMessage = analysis.missingContext;
    const categoryUpper = (analysis.category || '').toUpperCase();
    const isCategoryEnabled = enabledCategories.includes(categoryUpper);

    if (!isCategoryEnabled) {
      if (categoryUpper === 'INTERNAL') {
        missingContextMessage = "This looks like an internal email. Would you like me to draft a reply for this?";
      } else if (categoryUpper === 'NEWSLETTER') {
        missingContextMessage = "This looks like a newsletter or announcement. Would you like me to draft a reply?";
      } else if (categoryUpper === 'SPAM') {
        missingContextMessage = "This looks like a spam email. Would you like me to draft a reply?";
      } else {
        missingContextMessage = `This looks like a ${(analysis.category || '').toLowerCase()} email. Would you like me to draft a reply?`;
      }
    } else {
      if (!missingContextMessage || missingContextMessage === "null") {
        missingContextMessage = "I am missing some files or context needed to write a complete draft. Could you provide the details or upload the necessary documents below?";
      }
    }

    await s.addActivity(userId, {
      id: amberId,
      timestamp: new Date().toISOString(),
      category: categoryUpper,
      type: "context_needed",
      description: `Context needed for "${subject}"`,
      missingContext: missingContextMessage,
      requirements: analysis.requirements || [],
      body: bodyText,
      emailId: emailData.id,
      threadId: emailData.threadId,
      sender: from,
      subject,
      rfcMessageId
    });
    await s.addProcessedMessage(userId, emailData.id);
    console.log(`⚠️ Amber Card Created: ${amberId}`);
  } else {
    // IGNORE
    await s.addProcessedMessage(userId, emailData.id);
    console.log(`⏭️ Ignored (Non-Actionable/Notification)`);
  }
}

/**
 * Standalone async function to perform the scan inbox operations.
 * Fulfills a modular architecture suitable for Cloud Scheduler (HTTP triggers)
 * and future Pub/Sub webhook triggers.
 */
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
    const emailData = msgData.data;

    await processEmail(emailData, client, { gmail, store, cabinet, gemini });
    threadsHandledThisLoop.add(msg.threadId);
  }
}

/**
 * Stub for future Pub/Sub webhook notification handling.
 * Will parse historyId / messageId and call processEmail().
 */
export async function handlePubSubNotification(notificationData, client) {
  console.log(`[Pub/Sub Stub] Received notification for client: ${client.id}`);
  // In Phase 3, this will fetch details for the new message and call processEmail:
  // const emailData = await fetchNewMessage(notificationData);
  // await processEmail(emailData, client);
}

// HTTP Server trigger for Cloud Scheduler and future webhook integrations
const server = http.createServer(async (req, res) => {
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
});

if (process.env.NODE_ENV !== 'test') {
  server.listen(port, () => {
    console.log(`📡 Gmail Worker listening on port ${port}`);
  });
}

export { server };
