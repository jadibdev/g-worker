import { ClientStore, GmailUtils, GoogleOAuthClient, GeminiClient, PromptAssembler } from '@plaintextops/adk';
import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

async function manualScan() {
  const store = new ClientStore();
  const userId = "default-user";
  const client = await store.getClient(userId);
  
  // RESET THE PROCESSED ID FIRST
  const msgId = "19e4ba8714b16efc";
  if (client.processedMessageIds && client.processedMessageIds.includes(msgId)) {
    const updated = client.processedMessageIds.filter(id => id !== msgId);
    await store.db.collection('clients').doc(userId).update({ processedMessageIds: updated });
    console.log(`Reset ${msgId} in Firestore.`);
    client.processedMessageIds = updated; // Update local copy
  }

  // NOW RUN SCAN LOGIC
  const authClient = new GoogleOAuthClient();
  authClient.setRefreshToken(client.refreshToken);
  const auth = authClient.getClient();
  const gmail = google.gmail({ version: 'v1', auth });
  const gemini = new GeminiClient();

  const response = await gmail.users.messages.list({
    userId: 'me',
    q: 'label:INBOX -label:SENT -label:DRAFT',
    maxResults: 15,
  });

  const messages = response.data.messages || [];
  console.log(`Found ${messages.length} messages.`);
  
  for (const msg of messages) {
    if (client.processedMessageIds.includes(msg.id)) continue;
    
    console.log(`Processing: ${msg.id}`);
    const msgData = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
    const payload = msgData.data.payload;
    const headers = payload.headers;
    const subject = headers.find(h => h.name === 'Subject')?.value || 'No Subject';
    const from = headers.find(h => h.name === 'From')?.value || 'Unknown Sender';
    const toEmail = GmailUtils.extractEmail(from);
    const bodyText = GmailUtils.getBodyText(payload) || msgData.data.snippet || '';
    
    console.log(`\n📧 Reading: "${subject}"`);
    
    const enabledCategories = Object.entries(client.categories || {})
      .filter(([_, enabled]) => enabled)
      .map(([key]) => key.toUpperCase());

    const fullPrompt = PromptAssembler.assemble({
      userName: client.name || "The User",
      businessContext: client.businessContext,
      contact: (client.contacts || {})[toEmail],
      learnedRules: client.learnedRules || [],
      email: { sender: from, subject, body: bodyText },
      tone: client.tone || "Professional & Warm",
      allowedCategories: enabledCategories.join(", "),
      cabinet: client.cabinet || [],
      representationMode: client.representationMode || 'individual'
    });

    try {
      const analysis = await gemini.analyzeEmailWithContext(fullPrompt);
      console.log(`🤖 AI Analysis: Category=${analysis.category}, Confidence=${analysis.confidenceLevel}, Actionable=${analysis.isActionable}`);
      
      if (analysis.isActionable) {
        const isConfident = analysis.confidenceLevel === 'HIGH' || analysis.requirementsMet === true;
        if (enabledCategories.includes(analysis.category.toUpperCase()) && isConfident) {
          console.log(`✅ Writing draft...`);
          const draftId = await GmailUtils.createDraft(gmail, {
            to: from,
            subject: subject.startsWith('Re:') ? subject : `Re: ${subject}`,
            body: analysis.draftResponse,
            threadId: msg.threadId
          });
          await store.addDraft(userId, {
            threadId: msg.threadId,
            draftId: draftId,
            subject: subject,
            generatedResponse: analysis.draftResponse
          });
          console.log(`Draft Created: ${draftId}`);
        } else {
          console.log(`⚠️ Creating Amber Card...`);
          await store.addActivity(userId, {
            id: `amber_${msg.threadId}`,
            type: 'amber',
            title: `Needs Review: ${subject}`,
            description: `Missing context: ${analysis.missingContext}`,
            timestamp: new Date().toISOString(),
            status: 'pending',
            metadata: { threadId: msg.threadId, sender: from }
          });
        }
      } else {
        console.log(`⏭️ Ignored (Non-Actionable/Notification)`);
      }
      
      client.processedMessageIds.push(msg.id);
      await store.db.collection('clients').doc(userId).update({ processedMessageIds: client.processedMessageIds });
      console.log(`Marked as processed: ${msg.id}`);
    } catch (e) {
      console.error(e);
    }
  }
}

manualScan().catch(console.error);
