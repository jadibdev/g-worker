import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function checkClients() {
  const store = new ClientStore();
  const clients = await store.listClients();
  console.log(`=== Found ${clients.length} Clients ===`);
  for (const client of clients) {
    console.log(`\nClient ID: ${client.id}`);
    console.log(`  Name: ${client.name || 'N/A'}`);
    console.log(`  Email: ${client.email || 'N/A'}`);
    console.log(`  Worker Active: ${client.workerActive}`);
    console.log(`  Last Heartbeat: ${client.lastHeartbeat || 'N/A'}`);
    console.log(`  Scan Status: ${client.scanStatus || 'N/A'}`);
    console.log(`  Status: ${client.status || 'N/A'}`);
    console.log(`  Has Refresh Token: ${!!client.refreshToken}`);
  }
  console.log(`=========================`);
}

checkClients().catch(console.error);
