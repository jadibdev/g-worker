import { ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import { GoogleOAuthClient, GmailUtils } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function printBody() {
  const store = new ClientStore();
  const authClient = new GoogleOAuthClient();
  const userId = 'owner@example.com';
  const messageId = '19e6f873df3095b9';
  
  const client = await store.getClientMeta(userId);
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  
  const msgData = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
  const payload = msgData.data.payload;
  const bodyText = GmailUtils.getBodyText(payload) || msgData.data.snippet;
  
  console.log(`=== Full Email Body for message ${messageId} ===`);
  console.log(bodyText);
  console.log(`===============================================`);
}

printBody().catch(console.error);
