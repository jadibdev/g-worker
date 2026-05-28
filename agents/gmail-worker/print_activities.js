import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function printActivities() {
  const store = new ClientStore();
  const userId = 'owner@example.com';
  
  console.log(`=== Fetching activities for ${userId} ===`);
  const docRef = store.collection.doc(userId);
  const snapshot = await docRef.collection('activities').orderBy('timestamp', 'desc').limit(10).get();
  
  const activities = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
  console.log(`Found ${activities.length} activities.`);
  
  for (const a of activities) {
    console.log(`\n--------------------------------------------------`);
    console.log(`ID: ${a.id}`);
    console.log(`Timestamp: ${a.timestamp}`);
    console.log(`Category: ${a.category}`);
    console.log(`Type: ${a.type}`);
    console.log(`Description: "${a.description}"`);
    console.log(`Subject: "${a.subject}"`);
    console.log(`Sender: "${a.sender}"`);
    console.log(`Missing Context: "${a.missingContext}"`);
    console.log(`Requirements: ${JSON.stringify(a.requirements)}`);
    console.log(`Body snippet: "${a.body ? a.body.substring(0, 200) : 'N/A'}"`);
  }
  console.log(`=========================`);
}

printActivities().catch(console.error);
