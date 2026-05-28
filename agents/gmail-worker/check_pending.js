import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function checkPending() {
  const store = new ClientStore();
  const userId = 'owner@example.com';
  
  console.log(`=== Fetching pendingDrafts from Firestore for ${userId} ===`);
  const snapshot = await store.collection.doc(userId).collection('pendingDrafts').get();
  const pending = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
  console.log(`Found ${pending.length} pending drafts:`, JSON.stringify(pending, null, 2));
  console.log(`=========================`);
}

checkPending().catch(console.error);
