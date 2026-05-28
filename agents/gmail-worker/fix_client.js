import { ClientStore } from '@plaintextops/adk';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function fixClient() {
  const store = new ClientStore();
  const userId = 'owner@example.com';
  const messageId = '19e5ffb43fa2a121'; // Message ID for the AI outbound email
  const amberId = `amber_${messageId}`;
  
  console.log(`=== Updating client categories for ${userId} ===`);
  const categories = {
    lead: true,
    support: true,
    inquiry: true,
    newsletter: false,
    internal: false,
    spam: false
  };
  
  await store.saveClient(userId, { categories });
  console.log(`Successfully saved categories:`, categories);
  
  console.log(`=== Removing processed message ID ${messageId} from subcollection ===`);
  // Directly delete from processedMessages subcollection in Firestore
  await store.collection.doc(userId).collection('processedMessages').doc(messageId).delete();
  console.log(`Successfully deleted processed message: ${messageId}`);
  
  console.log(`=== Removing amber card activity ${amberId} ===`);
  await store.deleteActivity(userId, amberId);
  console.log(`Successfully deleted activity: ${amberId}`);
  
  console.log(`=== Complete! ===`);
}

fixClient().catch(console.error);
