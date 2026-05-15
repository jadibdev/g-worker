import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function purge() {
  console.log("=== Purging Stale Amber Cards ===");
  const store = new ClientStore();
  const userId = "default-user";
  
  const client = await store.getClientFull(userId);
  const activities = client.activities || [];
  
  const staleItems = activities.filter(a => a.type === "context_needed");
  
  console.log(`Found ${staleItems.length} stale cards to remove.`);
  
  for (const item of staleItems) {
    console.log(`  🗑️ Removing: ${item.description || item.id}`);
    await store.deleteActivity(userId, item.id);
  }

  console.log("============================");
}

purge().catch(console.error);
