import { describe, it, expect } from 'vitest';
import { analyzeContextGaps } from '../src/context/contextGapAnalyzer.js';

describe('contextGapAnalyzer', () => {
  it('identifies critical gaps when description or sign-off is missing', () => {
    const businessContext = {
      businessDescription: '',
      confidenceScore: 'LOW',
      signOff: '',
      keyInstructions: ['Rule 1']
    };

    const gaps = analyzeContextGaps(businessContext);

    expect(gaps).toHaveLength(2);
    expect(gaps.find(g => g.id === 'businessDescription')).toBeDefined();
    expect(gaps.find(g => g.id === 'businessDescription').priority).toBe('critical');
    expect(gaps.find(g => g.id === 'signOff')).toBeDefined();
    expect(gaps.find(g => g.id === 'signOff').priority).toBe('critical');
  });

  it('identifies medium gap when keyInstructions are missing or empty', () => {
    const businessContext = {
      businessDescription: 'SaaS Business',
      confidenceScore: 'HIGH',
      signOff: 'Best, Mo',
      keyInstructions: []
    };

    const gaps = analyzeContextGaps(businessContext);

    expect(gaps).toHaveLength(1);
    expect(gaps[0].id).toBe('keyInstructions');
    expect(gaps[0].priority).toBe('medium');
  });

  it('creates confirmation gap when confidence is MEDIUM', () => {
    const businessContext = {
      businessDescription: 'Inferred Roofing Company',
      confidenceScore: 'MEDIUM',
      signOff: 'Cheers',
      keyInstructions: ['Rule 1']
    };

    const gaps = analyzeContextGaps(businessContext);

    expect(gaps).toHaveLength(1);
    expect(gaps[0].id).toBe('businessDescription');
    expect(gaps[0].priority).toBe('confirmation');
    expect(gaps[0].autoFilled).toBe(true);
    expect(gaps[0].prefilled).toBe('Inferred Roofing Company');
  });

  it('identifies no gaps when all fields are present with HIGH confidence', () => {
    const businessContext = {
      businessDescription: 'Top Tier AI Agency',
      confidenceScore: 'HIGH',
      signOff: 'Best Regards, Sam',
      keyInstructions: ['Rule 1', 'Rule 2']
    };

    const gaps = analyzeContextGaps(businessContext);

    expect(gaps).toHaveLength(0);
  });
});
