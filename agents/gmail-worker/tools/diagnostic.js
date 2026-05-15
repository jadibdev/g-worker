import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function check() {
  const store = new ClientStore();
  const client = await store.getClient('default-user');
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() });

  const pending = client.pendingDrafts || [];
  console.log(`Checking ${pending.length} drafts...`);

  for (const p of pending) {
    try {
      console.log(`\n--- Draft: ${p.subject} (${p.draftId}) ---`);
      try {
        const draft = await gmail.users.drafts.get({ userId: 'me', id: p.draftId });
        console.log(`  Draft still exists. ID: ${draft.data.id}`);
      } catch (err) {
        console.log(`  Draft Error: ${err.code || err.status || (err.response && err.response.status)} - ${err.message}`);
      }

      const thread = await gmail.users.threads.get({ userId: 'me', id: p.threadId });
      const sentMsg = thread.data.messages.find(m => m.labelIds && m.labelIds.includes('SENT'));
      if (sentMsg) {
        console.log(`  SUCCESS: Found SENT message in thread ${p.threadId}. ID: ${sentMsg.id}`);
        console.log(`  Labels: ${sentMsg.labelIds.join(', ')}`);
      } else {
        console.log(`  No SENT message found in thread ${p.threadId}`);
      }
    } catch (err) {
      console.error(`  Error checking thread: ${err.message}`);
    }
  }
}

check();
