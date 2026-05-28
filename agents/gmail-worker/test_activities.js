import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function getClientDetails() {
  const store = new ClientStore();
  const userId = 'owner@example.com';
  const client = await store.getClientMeta(userId);
  if (!client) {
    console.log(`User ${userId} not found.`);
    return;
  }
  
  console.log(`=== Client details for: ${userId} ===`);
  console.log(JSON.stringify(client, null, 2));
  console.log(`=========================`);
}

getClientDetails().catch(console.error);
