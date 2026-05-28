import { ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import { GoogleOAuthClient } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function listAllDrafts() {
  const store = new ClientStore();
  const authClient = new GoogleOAuthClient();
  const userId = 'owner@example.com';
  
  const client = await store.getClientMeta(userId);
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  
  console.log(`=== Listing all drafts for ${userId} ===`);
  const response = await gmail.users.drafts.list({ userId: 'me' });
  const drafts = response.data.drafts || [];
  console.log(`Found ${drafts.length} drafts in Gmail.\n`);
  
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    try {
      const draftData = await gmail.users.drafts.get({ userId: 'me', id: d.id });
      const message = draftData.data.message;
      if (!message || !message.payload) continue;
      const headers = message.payload.headers;
      const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
      const to = headers.find(h => h.name === 'To')?.value || 'Unknown To';
      const from = headers.find(h => h.name === 'From')?.value || 'Unknown From';
      const date = headers.find(h => h.name === 'Date')?.value || 'Unknown Date';
      
      console.log(`[${i + 1}] Draft ID: ${d.id}`);
      console.log(`    Date: ${date}`);
      console.log(`    To: ${to}`);
      console.log(`    From: ${from}`);
      console.log(`    Subject: "${subject}"`);
      console.log(`-----------------------------------------------`);
    } catch (err) {
      console.error(`Error reading draft ${d.id}:`, err.message);
    }
  }
}

listAllDrafts().catch(console.error);
