import { google } from 'googleapis';

export class InboxScanner {
  constructor(authClient, geminiClient, store, userId) {
    this.authClient = authClient;
    this.geminiClient = geminiClient;
    this.store = store;
    this.userId = userId;
    
    const auth = this.authClient.getClient();
    this.gmail = google.gmail({ version: 'v1', auth });
  }

  async runFullScan() {
    try {
      console.log(`[InboxScanner] Starting full scan for ${this.userId}...`);
      await this.store.saveClient(this.userId, { scanStatus: "scanning", scanProgress: 0 });

      // Step 1: Fetch last 200 message headers
      const headers = await this.fetchMessageHeaders(200);
      await this.store.saveClient(this.userId, { scanProgress: 20 });

      // Step 2: Build contact map from headers
      const contacts = this.buildContactMap(headers);
      await this.store.saveClient(this.userId, { contacts, scanProgress: 50 });

      // Step 3: Fetch bodies for 30 sampled messages for business context
      const sampleMessages = await this.fetchSampleMessages(headers, 30);
      await this.store.saveClient(this.userId, { scanProgress: 80 });

      // Step 4: Infer Business Context
      const businessContext = await this.geminiClient.inferBusinessContext(sampleMessages);
      
      await this.store.saveClient(this.userId, { 
        businessContext: {
          ...businessContext,
          source: "auto-inferred"
        },
        scanProgress: 100,
        scanStatus: "complete",
        scanCompletedAt: new Date().toISOString()
      });

      console.log(`[InboxScanner] Scan complete for ${this.userId}. Confidence: ${businessContext.confidenceScore}`);
      return { contacts, businessContext };

    } catch (error) {
      console.error(`[InboxScanner] Scan failed for ${this.userId}:`, error.message);
      await this.store.saveClient(this.userId, { scanStatus: "failed" });
      throw error;
    }
  }

  async fetchMessageHeaders(maxResults = 200) {
    const res = await this.gmail.users.messages.list({
      userId: 'me',
      maxResults: maxResults,
    });
    
    const messages = res.data.messages || [];
    const headersList = [];

    for (const msg of messages) {
      const msgData = await this.gmail.users.messages.get({
        userId: 'me',
        id: msg.id,
        format: 'metadata',
        metadataHeaders: ['From', 'To', 'Subject', 'Date']
      });
      
      const headers = msgData.data.payload.headers;
      headersList.push({
        id: msg.id,
        threadId: msg.threadId,
        from: headers.find(h => h.name === 'From')?.value,
        to: headers.find(h => h.name === 'To')?.value,
        subject: headers.find(h => h.name === 'Subject')?.value,
        date: headers.find(h => h.name === 'Date')?.value,
      });
    }

    return headersList;
  }

  buildContactMap(headers) {
    const contacts = {};

    headers.forEach(h => {
      const from = h.from || "Unknown";
      const emailMatch = from.match(/<(.+)>/) || [null, from];
      const email = emailMatch[1].toLowerCase();
      const name = from.replace(/<.+>/, '').trim() || email;

      if (!contacts[email]) {
        contacts[email] = {
          name,
          messageCount: 0,
          firstSeen: h.date,
          lastSeen: h.date,
          lastSubject: h.subject,
          topics: []
        };
      }

      contacts[email].messageCount++;
      if (new Date(h.date) > new Date(contacts[email].lastSeen)) {
        contacts[email].lastSeen = h.date;
        contacts[email].lastSubject = h.subject;
      }
      if (new Date(h.date) < new Date(contacts[email].firstSeen)) {
        contacts[email].firstSeen = h.date;
      }
    });

    // Simple heuristic for relationship
    Object.keys(contacts).forEach(email => {
      const c = contacts[email];
      if (c.messageCount > 10) c.inferredRelationship = "frequent";
      else if (c.messageCount > 3) c.inferredRelationship = "collaborator";
      else c.inferredRelationship = "acquaintance";
    });

    return contacts;
  }

  async fetchSampleMessages(headers, count = 30) {
    // Take a mix of recent and some older if possible, but for simplicity just take first 30
    const sampleIds = headers.slice(0, count).map(h => h.id);
    const bodies = [];

    for (const id of sampleIds) {
      const msg = await this.gmail.users.messages.get({
        userId: 'me',
        id: id,
        format: 'snippet' // snippet is often enough for context and much faster/cheaper
      });
      bodies.push(msg.data.snippet);
    }

    return bodies;
  }
}
