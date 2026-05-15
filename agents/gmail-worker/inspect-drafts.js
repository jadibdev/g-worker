import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function inspect() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClientFull(userId);
  
  console.log("=== Pending Drafts Inspection ===");
  console.log(`✅ Drafts Sent Count: ${client.draftsSent || 0}`);
  console.log(`✅ Pending Drafts Count: ${client.pendingDrafts?.length || 0}`);
  
  for (const d of (client.pendingDrafts || [])) {
    console.log(`  - ID: ${d.draftId || d.id}, Thread: ${d.threadId}, Subject: ${d.subject}`);
  }
  console.log("============================");
}

inspect().catch(console.error);
