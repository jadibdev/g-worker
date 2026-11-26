export class LeadEnricher {
  /**
   * @param {import('../types/ai.ts').LegacyAIMethods} ai The AI client from `createServices`.
   */
  constructor(ai) {
    if (!ai) throw new Error('LeadEnricher requires an AI client (services.ai).');
    this.gemini = ai;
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
      const research = await this.gemini.researchDomain(prompt); 
      
      if (!research) return null;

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
