import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function printClientDetails() {
  const store = new ClientStore();
  
  for (const userId of ['owner@example.com', 'client@example.com']) {
    const client = await store.getClient(userId);
    console.log(`\n==========================================`);
    console.log(`Client ID: ${userId}`);
    if (!client) {
      console.log(`NOT FOUND`);
      continue;
    }
    console.log(`Name: ${client.name}`);
    console.log(`Status: ${client.status}`);
    console.log(`Worker Active: ${client.workerActive}`);
    console.log(`Tone: ${client.tone}`);
    console.log(`Categories:`, JSON.stringify(client.categories));
    console.log(`Business Context:`, JSON.stringify(client.businessContext));
    console.log(`Cabinet:`, (client.cabinet || []).map(f => `${f.name} (${f.type})`));
    console.log(`Learned Rules count:`, (client.learnedRules || []).length);
    console.log(`Contacts count:`, Object.keys(client.contacts || {}).length);
  }
  console.log(`==========================================`);
}

printClientDetails().catch(console.error);
