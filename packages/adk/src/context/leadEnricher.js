import { GeminiClient } from '../ai/geminiClient.js';

export class LeadEnricher {
  constructor() {
    this.gemini = new GeminiClient();
  }

  async enrich(email) {
    const domain = email.split('@')[1];
    if (!domain || domain === 'gmail.com' || domain === 'outlook.com' || domain === 'hotmail.com') {
      return null;
    }

    console.log(`🤖 Enriching lead for domain: ${domain}...`);

    const prompt = `
      Research the company associated with the domain: ${domain}.
      Provide a concise 1-2 sentence description of what they do, their industry, and their likely size or focus.
      
      Output format: 
      {
        "businessName": "Company Name",
        "businessDescription": "What they do...",
        "industry": "Industry"
      }
    `;

    try {
      // We'll reuse the structured output capability of GeminiClient
      const research = await this.gemini.analyzeEmailWithContext(prompt); 
      // Note: We might want a dedicated 'research' method, but for now this works if we pass the right prompt.
      // Actually, let's just use the basic completion if the schema is different.
      
      return {
        businessName: research.businessName || domain,
        businessDescription: research.businessDescription || "Could not find business details.",
        industry: research.industry || "Unknown",
        enrichedAt: new Date().toISOString(),
        source: 'ai-enriched'
      };
    } catch (err) {
      console.error(`❌ Lead enrichment failed for ${domain}:`, err);
      return null;
    }
  }
}
