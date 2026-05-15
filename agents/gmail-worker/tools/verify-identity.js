import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function verifyIdentity() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClientFull(userId);
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() });

  console.log("=== Worker Identity Check ===");
  try {
    const res = await gmail.users.getProfile({ userId: 'me' });
    console.log(`✅ Authorized Email: ${res.data.emailAddress}`);
    console.log(`✅ User ID: ${userId}`);
  } catch (err) {
    console.log(`❌ Failed to get profile: ${err.message}`);
  }
  console.log("=============================");
}

verifyIdentity().catch(console.error);
