import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function inspect() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClientFull(userId);
  
  console.log("=== Context Inspection ===");
  console.log(`✅ Business Context:`, client.businessContext);
  console.log(`✅ Learned Rules:`, JSON.stringify(client.learnedRules, null, 2));
  console.log("============================");
}

inspect().catch(console.error);
