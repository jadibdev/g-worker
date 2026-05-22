import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function listEmails() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClient(userId);
  if (!client) return console.log("No client");
  
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });

  const response = await gmail.users.messages.list({
    userId: 'me',
    q: 'label:INBOX -label:SENT -label:DRAFT',
    maxResults: 20,
  });

  const messages = response.data.messages || [];
  
  console.log(`Top 20 emails in inbox:`);
  for (const msg of messages) {
    const msgData = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
    const payload = msgData.data.payload;
    const subject = payload.headers.find(h => h.name === 'Subject')?.value;
    const date = payload.headers.find(h => h.name === 'Date')?.value;
    const from = payload.headers.find(h => h.name === 'From')?.value;
    console.log(`- [${date}] From: ${from} | Subject: ${subject}`);
  }
}

listEmails().catch(console.error);
