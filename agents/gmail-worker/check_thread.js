import { ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import { GoogleOAuthClient, GmailUtils } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function checkThread() {
  const store = new ClientStore();
  const authClient = new GoogleOAuthClient();
  const userId = 'owner@example.com';
  const threadId = '19e6f873df3095b9';
  
  const client = await store.getClientMeta(userId);
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  
  console.log(`=== Fetching thread ${threadId} for ${userId} ===`);
  try {
    const thread = await gmail.users.threads.get({ userId: 'me', id: threadId });
    const messages = thread.data.messages || [];
    console.log(`Found ${messages.length} messages in thread.`);
    
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i];
      const headers = msg.payload.headers;
      const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
      const to = headers.find(h => h.name === 'To')?.value || 'Unknown To';
      const from = headers.find(h => h.name === 'From')?.value || 'Unknown From';
      const date = headers.find(h => h.name === 'Date')?.value || 'Unknown Date';
      const labels = msg.labelIds || [];
      
      console.log(`[${i + 1}] Message ID: ${msg.id}`);
      console.log(`    Date: ${date}`);
      console.log(`    From: ${from}`);
      console.log(`    To: ${to}`);
      console.log(`    Subject: "${subject}"`);
      console.log(`    Labels: ${JSON.stringify(labels)}`);
      console.log(`-----------------------------------------------`);
    }
  } catch (err) {
    console.error(`Error reading thread ${threadId}:`, err.message);
  }
}

checkThread().catch(console.error);
