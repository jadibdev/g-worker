import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function checkStore() {
  const store = new ClientStore();
  const userId = "default-user";
  
  const client = await store.getClient(userId);
  console.log(`User Name: ${client.name}`);
  console.log(`Pending Drafts: ${JSON.stringify(client.pendingDrafts)}`);
  
  const activities = await store.getRecentActivities(userId, 50);
  console.log(`\nRecent Activities:`);
  activities.forEach(a => {
    console.log(`- ${a.timestamp} | ${a.category} | ${a.type} | ${a.id} | ${a.description}`);
  });
}

checkStore().catch(console.error);
