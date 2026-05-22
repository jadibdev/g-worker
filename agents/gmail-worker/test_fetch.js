import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function check() {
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
    maxResults: 15,
  });

  const messages = response.data.messages || [];
  console.log(`Inbox messages count: ${messages.length}`);
  
  const processedList = client.processedMessageIds || [];
  console.log(`Processed messages count: ${processedList.length}`);

  for (const msg of messages) {
    const isProcessed = processedList.includes(msg.id);
    console.log(`- Message ID: ${msg.id}, Thread ID: ${msg.threadId}, Processed: ${isProcessed}`);
    const msgData = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
    const subject = msgData.data.payload.headers.find(h => h.name === 'Subject')?.value;
    console.log(`  Subject: ${subject}`);
  }
}

check().catch(console.error);
