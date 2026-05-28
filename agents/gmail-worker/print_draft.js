import { ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import { GoogleOAuthClient, GmailUtils } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function printDraft() {
  const store = new ClientStore();
  const authClient = new GoogleOAuthClient();
  const userId = 'owner@example.com';
  
  const client = await store.getClientMeta(userId);
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  
  // List drafts
  console.log(`=== Fetching drafts for ${userId} ===`);
  const response = await gmail.users.drafts.list({ userId: 'me' });
  const drafts = response.data.drafts || [];
  console.log(`Found ${drafts.length} drafts in Gmail.`);
  
  for (const d of drafts) {
    const draftData = await gmail.users.drafts.get({ userId: 'me', id: d.id });
    const message = draftData.data.message;
    const headers = message.payload.headers;
    const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
    const to = headers.find(h => h.name === 'To')?.value || 'Unknown To';
    const bodyText = GmailUtils.getBodyText(message.payload) || message.snippet;
    
    if (subject.toLowerCase().includes('orbitflow') || to.toLowerCase().includes('orbitflow')) {
      console.log(`\n===============================================`);
      console.log(`Draft ID: ${d.id}`);
      console.log(`To: ${to}`);
      console.log(`Subject: "${subject}"`);
      console.log(`-----------------------------------------------`);
      console.log(bodyText);
      console.log(`===============================================`);
    }
  }
}

printDraft().catch(console.error);
