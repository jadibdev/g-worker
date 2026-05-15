import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function inspect() {
  console.log("=== Firestore Diagnostic ===");
  const store = new ClientStore();
  const userId = "default-user";
  
  const client = await store.getClientFull(userId);
  
  if (!client) {
    console.log(`❌ User ${userId} not found!`);
    return;
  }

  console.log(`✅ User: ${client.name || 'Unknown'}`);
  console.log(`✅ Categories:`, JSON.stringify(client.categories, null, 2));
  console.log(`✅ Processed Messages Count: ${client.processedMessageIds?.length || 0}`);
  
  if (client.processedMessageIds?.length > 0) {
    console.log(`✅ Sample Processed IDs: ${client.processedMessageIds.slice(0, 5).join(', ')}`);
  }

  console.log(`✅ Pending Drafts Count: ${client.pendingDrafts?.length || 0}`);
  console.log("============================");
}

inspect().catch(console.error);
