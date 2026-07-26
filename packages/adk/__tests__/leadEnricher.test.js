import { vi, describe, it, expect } from 'vitest';
import { LeadEnricher } from '../src/context/leadEnricher.js';

// Mock the GeminiClient to prevent API requests
vi.mock('../src/ai/geminiClient.js', () => {
  return {
    GeminiClient: vi.fn().mockImplementation(() => {
      return {
        researchDomain: vi.fn().mockImplementation((prompt) => {
          if (prompt.includes('stripe.com')) {
            return Promise.resolve({
              businessName: 'Stripe Inc.',
              businessDescription: 'Global online payment processing platform.',
              industry: 'Financial Services'
            });
          }
          return Promise.resolve(null);
        })
      };
    })
  };
});

describe('LeadEnricher', () => {
  it('skips enrichment for generic domains (gmail.com, outlook.com, hotmail.com)', async () => {
    const enricher = new LeadEnricher();

    expect(await enricher.enrich('user@gmail.com')).toBeNull();
    expect(await enricher.enrich('user@outlook.com')).toBeNull();
    expect(await enricher.enrich('user@hotmail.com')).toBeNull();
  });

  it('performs enrichment for valid custom corporate domains', async () => {
    const enricher = new LeadEnricher();

    const result = await enricher.enrich('sales@example-corp.com');

    expect(result).not.toBeNull();
    expect(result.businessName).toBe('Stripe Inc.');
    expect(result.businessDescription).toBe('Global online payment processing platform.');
    expect(result.industry).toBe('Financial Services');
    expect(result.source).toBe('ai-enriched');
    expect(result.enrichedAt).toBeDefined();
  });

  it('gracefully returns null if researchDomain returns null or fails', async () => {
    const enricher = new LeadEnricher();

    const result = await enricher.enrich('info@unknowncorp.com');
    expect(result).toBeNull();
  });
});
