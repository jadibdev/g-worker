import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function checkSpecific() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClientFull(userId);
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() });

  const targetId = "r1603267845393356430";
  console.log(`=== Checking Draft: ${targetId} ===`);
  
  try {
    const res = await gmail.users.drafts.get({ userId: 'me', id: targetId });
    console.log(`✅ Gmail says the draft STILL EXISTS. ID: ${res.data.id}`);
  } catch (err) {
    console.log(`❌ Gmail says the draft is GONE. Error: ${err.message}`);
  }
  console.log("============================");
}

checkSpecific().catch(console.error);
