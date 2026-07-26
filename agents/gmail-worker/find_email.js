import { ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import { GoogleOAuthClient } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function findEmail() {
  const store = new ClientStore();
  const authClient = new GoogleOAuthClient();
  const userId = 'owner@example.com';
  
  const client = await store.getClientMeta(userId);
  if (!client) {
    console.log(`User ${userId} not found.`);
    return;
  }
  
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  
  const query = 'SDR or outbound or client';
  console.log(`=== Searching Gmail for query: "${query}" ===`);
  const response = await gmail.users.messages.list({
    userId: 'me',
    q: query,
    maxResults: 15,
  });
  
  const messages = response.data.messages || [];
  console.log(`Found ${messages.length} messages matching query.`);
  
  for (const msg of messages) {
    const msgData = await gmail.users.messages.get({
      userId: 'me',
      id: msg.id,
      format: 'metadata',
      metadataHeaders: ['Subject', 'From', 'Date']
    });
    
    const headers = msgData.data.payload.headers;
    const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
    const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
    const date = headers.find(h => h.name === 'Date')?.value || 'Unknown Date';
    
    console.log(`- ID: ${msg.id}`);
    console.log(`  Date: ${date}`);
    console.log(`  From: ${from}`);
    console.log(`  Subject: "${subject}"`);
    console.log(`  Snippet: "${msgData.data.snippet}"`);
    console.log(`  Labels: ${JSON.stringify(msgData.data.labelIds)}`);
    console.log(`--------------------------------------------------`);
  }
}

findEmail().catch(console.error);
