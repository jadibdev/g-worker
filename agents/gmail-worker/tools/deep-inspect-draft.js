import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function deepInspect() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClientFull(userId);
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() });

  const targetId = "r1603267845393356430";
  console.log(`=== Deep Inspecting Draft: ${targetId} ===`);
  
  try {
    const res = await gmail.users.drafts.get({ userId: 'me', id: targetId });
    const msg = res.data.message;
    console.log(`✅ Draft Found. Message ID: ${msg.id}`);
    console.log(`✅ Labels: ${JSON.stringify(msg.labelIds)}`);
    
    // Check if the message ID itself is in a sent state
    const msgDetails = await gmail.users.messages.get({ userId: 'me', id: msg.id });
    console.log(`✅ Message Labels: ${JSON.stringify(msgDetails.data.labelIds)}`);
    
  } catch (err) {
    console.log(`❌ Draft lookup failed: ${err.message}`);
  }
  console.log("============================");
}

deepInspect().catch(console.error);
