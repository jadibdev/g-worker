import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function repair() {
  console.log("=== Firestore Repair ===");
  const store = new ClientStore();
  const userId = "default-user";
  
  const defaults = {
    categories: {
      lead: true,
      support: true,
      inquiry: true,
      newsletter: false,
      internal: false,
      spam: false
    },
    workerActive: true
  };

  await store.saveClient(userId, defaults);
  console.log(`✅ User ${userId} categories restored.`);
  console.log("============================");
}

repair().catch(console.error);
