import { GoogleOAuthClient, GeminiClient, ClientStore, PromptAssembler, GmailUtils } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function analyzeTest() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClient(userId);
  
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });

  const msgId = "19e4ba8714b16efc"; // The Guest speaker email
  
  const msgData = await gmail.users.messages.get({ userId: 'me', id: msgId, format: 'full' });
  const payload = msgData.data.payload;
  const headers = payload.headers;
  const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
  const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
  const toEmail = GmailUtils.extractEmail(from);
  const bodyText = GmailUtils.getBodyText(payload) || msgData.data.snippet || "No body content available.";
  
  console.log(`Subject: ${subject}`);
  console.log(`Body: ${bodyText.substring(0, 100)}...`);

  const enabledCategories = Object.entries(client.categories || {})
      .filter(([_, enabled]) => enabled)
      .map(([key]) => key.toUpperCase());

  const fullPrompt = PromptAssembler.assemble({
    userName: client.name || "The User",
    businessContext: client.businessContext,
    contact: (client.contacts || {})[toEmail],
    learnedRules: client.learnedRules || [],
    email: { sender: from, subject, body: bodyText },
    tone: client.tone || "Professional & Warm",
    allowedCategories: enabledCategories.join(", "),
    cabinet: client.cabinet || [],
    representationMode: client.representationMode || 'individual'
  });

  console.log("--- PROMPT START ---");
  console.log(fullPrompt.substring(0, 500) + "...");
  console.log("--- PROMPT END ---");

  const gemini = new GeminiClient();
  const analysis = await gemini.analyzeEmailWithContext(fullPrompt);
  
  console.log(`AI Output:`);
  console.dir(analysis);
}

analyzeTest().catch(console.error);
