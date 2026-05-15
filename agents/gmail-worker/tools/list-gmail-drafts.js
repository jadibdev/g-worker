import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function list() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClientFull(userId);
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() });

  console.log("=== Active Gmail Drafts ===");
  const res = await gmail.users.drafts.list({ userId: 'me' });
  const drafts = res.data.drafts || [];
  
  if (drafts.length === 0) {
    console.log("No active drafts found in Gmail.");
  } else {
    for (const d of drafts) {
      const details = await gmail.users.drafts.get({ userId: 'me', id: d.id });
      const msg = details.data.message;
      const headers = msg.payload.headers;
      const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
      console.log(`  - ID: ${d.id}, Subject: ${subject}`);
    }
  }
  console.log("============================");
}

list().catch(console.error);
