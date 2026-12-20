import { gmail } from '@googleapis/gmail';
import * as GmailUtils from '../utils/gmailUtils.js';

/**
 * What the onboarding scan reads. Gmail allows 6,000 quota units a minute per
 * user; a header read costs 20 and a full read 60, so this takes about 3,200 and
 * leaves room for the drafting that starts right after it.
 */
export const HEADER_COUNT = 100;
export const SAMPLE_COUNT = 20;

export class InboxScanner {
  /**
   * @param {{ enforceAllowance?: boolean, gmail?: object }} [options] With `enforceAllowance`
   *   (hosted), the business-context inference, the one model call here, runs once per account.
   *   `gmail` replaces the client built from `authClient`.
   */
  constructor(authClient, geminiClient, store, userId, { enforceAllowance = false, gmail: gmailApi } = {}) {
    this.enforceAllowance = enforceAllowance;
    this.authClient = authClient;
    this.geminiClient = geminiClient;
    this.store = store;
    this.userId = userId;
    
    this.gmail = gmailApi ?? gmail({ version: 'v1', auth: this.authClient.getClient() });
  }

  async runFullScan() {
    try {
      console.log(`[InboxScanner] Starting full scan for ${this.userId}...`);
      await this.store.saveClient(this.userId, { scanStatus: "scanning", scanProgress: 0 });

      // Get user's own email for sent/received tracking
      const profile = await this.gmail.users.getProfile({ userId: 'me' });
      this.userEmail = profile.data.emailAddress.toLowerCase();
      this.userDomain = this.userEmail.split('@')[1];

      // Step 1: Fetch the latest message headers (Batched)
      const headers = await this.fetchMessageHeaders(HEADER_COUNT);
      await this.store.saveClient(this.userId, { scanProgress: 30 });

      // Step 2: Build contact map from headers
      const contacts = this.buildContactMap(headers);
      await this.store.saveClient(this.userId, { contacts, scanProgress: 60 });

      // Step 3: Fetch bodies for a sample of them (Full bodies)
      const sampleMessages = await this.fetchSampleMessages(headers, SAMPLE_COUNT);
      await this.store.saveClient(this.userId, { scanProgress: 85 });

      // Step 4: Infer Business Context
      const currentClient = await this.store.getClient(this.userId);
      const hasManualContext = currentClient?.businessContext && currentClient.businessContext.source !== 'auto-inferred';
      let businessContext = currentClient?.businessContext;
      
      if (hasManualContext) {
        console.log(`[InboxScanner] Preserving manual context for ${this.userId}. Skipping inference overwrite.`);
        await this.store.saveClient(this.userId, { 
          scanProgress: 100,
          scanStatus: "complete",
          scanCompletedAt: new Date().toISOString()
        });
      } else if (this.enforceAllowance && !(await this.store.claimOnboardingInference(this.userId))) {
        console.log(`[InboxScanner] Inference already used for ${this.userId}. Keeping the stored context.`);
        await this.store.saveClient(this.userId, {
          scanProgress: 100,
          scanStatus: "complete",
          scanCompletedAt: new Date().toISOString()
        });
      } else {
        businessContext = await this.geminiClient.inferBusinessContext(sampleMessages);
        await this.store.saveClient(this.userId, { 
          businessContext: { ...businessContext, source: "auto-inferred" },
          scanProgress: 100,
          scanStatus: "complete",
          scanCompletedAt: new Date().toISOString()
        });
      }

      console.log(`[InboxScanner] Scan complete for ${this.userId}. Confidence: ${businessContext?.confidenceScore || 'N/A'}`);
      return { contacts, businessContext };

    } catch (error) {
      console.error(`[InboxScanner] Scan failed for ${this.userId}:`, error.message);
      await this.store.saveClient(this.userId, { scanStatus: "failed" });
      throw error;
    }
  }

  async fetchMessageHeaders(maxResults = HEADER_COUNT) {
    const res = await this.gmail.users.messages.list({
      userId: 'me',
      maxResults: maxResults,
    });
    
    const messages = res.data.messages || [];
    const headersList = [];

    // Process in chunks of 20 to stay within rate limits and improve speed
    for (let i = 0; i < messages.length; i += 20) {
      const chunk = messages.slice(i, i + 20);
      const results = await Promise.all(chunk.map(msg =>
        this.gmail.users.messages.get({
          userId: 'me',
          id: msg.id,
          format: 'metadata',
          metadataHeaders: ['From', 'To', 'Subject', 'Date']
        })
      ));

      headersList.push(...results.map(r => {
        const headers = r.data.payload.headers;
        return {
          id: r.data.id,
          threadId: r.data.threadId,
          from: headers.find(h => h.name === 'From')?.value,
          to: headers.find(h => h.name === 'To')?.value,
          subject: headers.find(h => h.name === 'Subject')?.value,
          date: headers.find(h => h.name === 'Date')?.value,
        };
      }));
    }

    return headersList;
  }

  buildContactMap(headers) {
    const contacts = {};

    headers.forEach(h => {
      const fromEmail = GmailUtils.extractEmail(h.from || "");
      const toEmail = GmailUtils.extractEmail(h.to || "");
      const isSent = fromEmail === this.userEmail;
      
      // Determine which email in this header is the "contact"
      const contactEmail = isSent ? toEmail : fromEmail;
      const contactName = isSent ? contactEmail : GmailUtils.extractName(h.from);

      if (!contactEmail || contactEmail === this.userEmail) return;

      if (!contacts[contactEmail]) {
        contacts[contactEmail] = {
          name: contactName,
          sentCount: 0,
          receivedCount: 0,
          firstSeen: h.date,
          lastSeen: h.date,
          lastSubject: h.subject,
          topics: []
        };
      }

      const c = contacts[contactEmail];
      if (isSent) c.sentCount++;
      else c.receivedCount++;

      if (new Date(h.date) > new Date(c.lastSeen)) {
        c.lastSeen = h.date;
        c.lastSubject = h.subject;
      }
      if (new Date(h.date) < new Date(c.firstSeen)) {
        c.firstSeen = h.date;
      }
    });

    // Relationship heuristics
    Object.keys(contacts).forEach(email => {
      const c = contacts[email];
      const total = c.sentCount + c.receivedCount;
      const domain = email.split('@')[1];

      if (domain === this.userDomain) {
        c.inferredRelationship = "internal";
      } else if (c.sentCount === 0 && c.receivedCount > 5) {
        c.inferredRelationship = "newsletter";
      } else if (c.sentCount > 3 && c.receivedCount > 3) {
        c.inferredRelationship = "client";
      } else if (total > 1) {
        c.inferredRelationship = "lead";
      } else {
        c.inferredRelationship = "unknown";
      }
      
      c.messageCount = total; // Compatibility
    });

    return contacts;
  }

  async fetchSampleMessages(headers, count = SAMPLE_COUNT) {
    // Focus on SENT messages if possible as they contain the user's voice
    const sentMessages = headers.filter(h => GmailUtils.extractEmail(h.from) === this.userEmail);
    const otherMessages = headers.filter(h => GmailUtils.extractEmail(h.from) !== this.userEmail);
    
    // Mix: up to two thirds sent, the rest received
    const sent = sentMessages.slice(0, Math.ceil(count * 2 / 3));
    const sampleIds = [...sent, ...otherMessages.slice(0, count - sent.length)].map(h => h.id);

    const bodies = [];

    // Sequential here is fine since it's a small sample and we want to avoid hitting body size limits in batch
    for (const id of sampleIds) {
      try {
        const msg = await this.gmail.users.messages.get({
          userId: 'me',
          id: id,
          format: 'full'
        });
        const text = GmailUtils.getBodyText(msg.data.payload);
        if (text) bodies.push(text.slice(0, 5000)); // Limit per email to stay in context window
      } catch (e) {
        // The context is learned once, so don't learn it from a sample the limit cut short.
        if (GmailUtils.isRateLimited(e)) throw e;
        console.warn(`[InboxScanner] Failed to fetch full body for ${id}:`, e.message);
      }
    }

    return bodies;
  }
}
