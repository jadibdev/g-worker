import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function checkAll() {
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
    maxResults: 50,
  });

  const messages = response.data.messages || [];
  const processedList = client.processedMessageIds || [];
  
  const unprocessed = [];
  for (const msg of messages) {
    if (!processedList.includes(msg.id)) {
      const msgData = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
      const subject = msgData.data.payload.headers.find(h => h.name === 'Subject')?.value;
      unprocessed.push({ id: msg.id, subject });
    }
  }

  console.log(`Unprocessed messages in top 50:`);
  console.dir(unprocessed);
}

checkAll().catch(console.error);
