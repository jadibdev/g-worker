import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const delay = ms => new Promise(res => setTimeout(res, ms));

async function resetProcessed() {
  const store = new ClientStore();
  const userId = "default-user";
  
  let client = null;
  for (let i = 0; i < 5; i++) {
    try {
      client = await store.getClient(userId);
      if (client) break;
    } catch (e) {
      console.log(`Fetch failed: ${e.message}, retrying...`);
      await delay(2000);
    }
  }

  if (!client) return console.error("Could not fetch client");

  const msgId = "19e4ba8714b16efc";
  if (client.processedMessageIds && client.processedMessageIds.includes(msgId)) {
    const updated = client.processedMessageIds.filter(id => id !== msgId);
    
    // update client data in firestore
    for (let i = 0; i < 5; i++) {
      try {
        const docRef = store.db.collection('clients').doc(userId);
        await docRef.update({ processedMessageIds: updated });
        console.log(`Successfully removed ${msgId} from processed list.`);
        return;
      } catch (e) {
        console.log(`Update failed: ${e.message}, retrying...`);
        await delay(2000);
      }
    }
  } else {
    console.log(`Message ${msgId} not found in processed list.`);
  }
}

resetProcessed().catch(console.error);
