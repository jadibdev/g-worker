import { ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import { GoogleOAuthClient, GmailUtils } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function checkAttachments() {
  const store = new ClientStore();
  const authClient = new GoogleOAuthClient();
  const userId = 'owner@example.com';
  const msgId = '19e6f996e80ea31b';
  
  const client = await store.getClientMeta(userId);
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  
  console.log(`=== Fetching message ${msgId} details ===`);
  const res = await gmail.users.messages.get({ userId: 'me', id: msgId });
  const payload = res.data.payload;
  
  console.log(`Subject: ${payload.headers.find(h => h.name === 'Subject')?.value}`);
  
  // Find attachments
  const parts = payload.parts || [];
  console.log(`Parts count: ${parts.length}`);
  
  for (const part of parts) {
    console.log(`Part mimeType: ${part.mimeType}, filename: "${part.filename}"`);
    if (part.body && part.body.attachmentId) {
      console.log(`  Attachment ID: ${part.body.attachmentId}`);
      console.log(`  Size: ${part.body.size} bytes`);
    }
  }
}

checkAttachments().catch(console.error);
