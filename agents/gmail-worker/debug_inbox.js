import { ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import { GoogleOAuthClient } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function debugInbox() {
  const store = new ClientStore();
  const authClient = new GoogleOAuthClient();
  const userId = 'owner@example.com';
  
  const client = await store.getClient(userId);
  if (!client) {
    console.log(`User ${userId} not found.`);
    return;
  }
  
  if (!client.refreshToken) {
    console.log(`No refresh token for ${userId}.`);
    return;
  }
  
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  
  console.log(`=== Fetching inbox for ${userId} ===`);
  const response = await gmail.users.messages.list({
    userId: 'me',
    q: 'label:INBOX -label:SENT -label:DRAFT',
    maxResults: 30,
  });
  
  const messages = response.data.messages || [];
  console.log(`Found ${messages.length} messages in inbox.`);
  
  const processedList = client.processedMessageIds || [];
  console.log(`User has ${processedList.length} processed message IDs in Firestore.\n`);
  
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const isProcessed = processedList.includes(msg.id);
    
    // Fetch message details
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
    
    console.log(`[${i + 1}] Message ID: ${msg.id}`);
    console.log(`    Date: ${date}`);
    console.log(`    From: ${from}`);
    console.log(`    Subject: "${subject}"`);
    console.log(`    Processed in Firestore: ${isProcessed ? '✅ Yes' : '❌ No'}`);
    console.log(`    Snippet: "${msgData.data.snippet}"`);
    console.log(`--------------------------------------------------`);
  }
}

debugInbox().catch(console.error);
