import dotenv from 'dotenv';
dotenv.config();

import { ClientStore } from './packages/adk/src/store/clientStore.js';
import { CabinetStore } from './packages/adk/src/store/cabinetStore.js';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

async function backfillPdfs() {
  console.log('Starting PDF contentExcerpt backfill script...');
  const clientStore = new ClientStore();
  const cabinetStore = new CabinetStore();
  
  try {
    const clients = await clientStore.collection.get();
    
    for (const clientDoc of clients.docs) {
      const userId = clientDoc.id;
      console.log(`Processing client: ${userId}`);
      
      const filesSnapshot = await clientStore.collection.doc(userId).collection('cabinet').get();
      
      for (const fileDoc of filesSnapshot.docs) {
        const fileData = fileDoc.data();
        
        // Check if it's a PDF and missing a valid contentExcerpt
        if (fileData.name.toLowerCase().endsWith('.pdf') && !fileData.contentExcerpt) {
          console.log(`  -> Found legacy PDF missing excerpt: ${fileData.name} (${fileDoc.id})`);
          
          try {
            console.log(`     Downloading ${fileData.storageName}...`);
            const buffer = await cabinetStore.downloadFile(userId, fileData.storageName);
            
            if (buffer) {
              console.log(`     Parsing PDF...`);
              const parsed = await pdfParse(buffer);
              let excerpt = parsed.text.trim();
              
              if (excerpt.length > 5000) {
                excerpt = excerpt.substring(0, 5000);
              }
              
              console.log(`     Extracted ${excerpt.length} characters. Updating database...`);
              await fileDoc.ref.update({
                contentExcerpt: excerpt
              });
              
              console.log(`     ✅ Successfully backfilled ${fileData.name}.`);
            } else {
              console.log(`     ❌ Could not download file buffer for ${fileData.name}.`);
            }
          } catch (err) {
            console.error(`     ❌ Error processing ${fileData.name}:`, err.message);
          }
        }
      }
    }
    
    console.log('\nBackfill complete!');
  } catch (error) {
    console.error('Fatal error during backfill:', error);
  }
}

backfillPdfs().then(() => process.exit(0));
