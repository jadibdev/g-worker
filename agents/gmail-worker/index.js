import { GoogleOAuthClient, GeminiClient, ClientStore, PromptAssembler } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

// Helper to construct a raw RFC 2822 email for the Draft
function makeEmail(to, from, subject, message, messageId) {
  const str = [
    `To: ${to}`,
    `From: ${from}`,
    `Subject: Re: ${subject}`,
    `In-Reply-To: ${messageId}`,
    `References: ${messageId}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset="UTF-8"`,
    '',
    message,
  ].join('\n');
  return Buffer.from(str).toString('base64url');
}

async function runWorker() {
  console.log("=== Phase 2: Multi-Tenant Worker Loop ===");
  
  const store = new ClientStore();
  const clients = await store.listClients();
  const clientEntries = Object.entries(await store._readData()); // To get userIds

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
      const gemini = new GeminiClient();

      const response = await gmail.users.messages.list({
        userId: 'me',
        maxResults: 15,
      });

      const messages = response.data.messages || [];
      if (messages.length === 0) {
        console.log("No new emails.");
        continue;
      }

      for (const msg of messages) {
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
        
        const toEmailMatch = from.match(/<(.+)>/);
        const toEmail = toEmailMatch ? toEmailMatch[1] : from;
        
        console.log(`--------------------------------------------------`);
        console.log(`📧 Reading: "${subject}"`);
        
        let bodyText = "";
        if (payload.parts && payload.parts.length > 0) {
          const part = payload.parts.find(p => p.mimeType === 'text/plain') || payload.parts[0];
          if (part && part.body && part.body.data) {
             bodyText = Buffer.from(part.body.data, 'base64').toString('utf-8');
          }
        } else if (payload.body && payload.body.data) {
          bodyText = Buffer.from(payload.body.data, 'base64').toString('utf-8');
        } else {
          bodyText = msgData.data.snippet || "No body content available.";
        }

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
          allowedCategories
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
          const rawMessage = makeEmail(toEmail, "me", subject, analysis.draftResponse, rfcMessageId);
          
          await gmail.users.drafts.create({
            userId: 'me',
            requestBody: {
              message: {
                raw: rawMessage,
                threadId: msg.threadId
              }
            }
          });
          console.log(`✅ Draft Created in thread!`);
          
          await store.incrementAnalytics(userId, 'draftsCreated');
          await store.logActivity(userId, {
            category: analysis.category.toUpperCase(),
            description: `Draft created for "${subject}"`
          });
        } else {
          if (!analysis.isActionable) {
            console.log(`ℹ️  Skipping: Gemini determined this email is not actionable.`);
          } else if (!analysis.draftResponse) {
            console.log(`ℹ️  Skipping: Gemini determined no draft is needed.`);
          } else if (!isCategoryAllowed) {
            console.log(`ℹ️  Skipping: Category "${analysis.category}" is currently disabled in your settings.`);
          }
        }

        await store.recordProcessedMessage(userId, msg.id);
      }

      // Heartbeat: Update the client's timestamp even if no work was done
      await store.saveClient(userId, {});
      console.log(`✅ Finished processing for ${userId}`);
    } catch (error) {
      console.error(`❌ Failed for ${userId}:`, error.message);
    }
  }
}

async function startLoop() {
  console.log("Starting Gmail Worker Loop (Cron every 30s)...");
  await runWorker();
  setInterval(async () => {
    await runWorker();
  }, 30000);
}

startLoop();
