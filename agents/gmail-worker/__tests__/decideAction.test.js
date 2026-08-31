import { describe, it, expect } from 'vitest';
import { decideAction } from '../index.js';

describe('gmail-worker - decideAction truth table', () => {
  const enabledCategories = ['LEAD', 'SUPPORT', 'INQUIRY'];

  // Truth Table Dimensions:
  // 1. isActionable: true, false
  // 2. category: in enabledCategories (e.g. 'LEAD'), NOT in enabledCategories (e.g. 'SPAM')
  // 3. confidenceLevel: 'HIGH', 'LOW', 'MEDIUM', etc.
  // 4. requirementsMet: true, false, undefined

  it('always returns ignore if analysis is not actionable', () => {
    // isActionable = false / undefined / null
    expect(decideAction(null, enabledCategories)).toBe('ignore');
    expect(decideAction({}, enabledCategories)).toBe('ignore');
    expect(decideAction({ isActionable: false }, enabledCategories)).toBe('ignore');
    expect(decideAction({ isActionable: false, category: 'LEAD', confidenceLevel: 'HIGH' }, enabledCategories)).toBe('ignore');
  });

  describe('when analysis is actionable', () => {
    it('returns draft if category is enabled AND confidenceLevel is HIGH', () => {
      const analysis = {
        isActionable: true,
        category: 'LEAD',
        confidenceLevel: 'HIGH',
        requirementsMet: false
      };
      expect(decideAction(analysis, enabledCategories)).toBe('draft');
    });

    it('returns draft if category is enabled AND requirementsMet is true (even if confidence is low)', () => {
      const analysis = {
        isActionable: true,
        category: 'SUPPORT',
        confidenceLevel: 'LOW',
        requirementsMet: true
      };
      expect(decideAction(analysis, enabledCategories)).toBe('draft');
    });

    it('returns draft if category is enabled AND both confidence is HIGH and requirementsMet is true', () => {
      const analysis = {
        isActionable: true,
        category: 'INQUIRY',
        confidenceLevel: 'HIGH',
        requirementsMet: true
      };
      expect(decideAction(analysis, enabledCategories)).toBe('draft');
    });

    it('returns amber if category is enabled BUT confidence is not high AND requirements are not met', () => {
      const analysis = {
        isActionable: true,
        category: 'LEAD',
        confidenceLevel: 'LOW',
        requirementsMet: false
      };
      expect(decideAction(analysis, enabledCategories)).toBe('amber');
    });

    it('returns amber if confidenceLevel is LOW and requirementsMet is false, even if draftResponse has hallucinated text (>20 chars)', () => {
      const analysis = {
        isActionable: true,
        category: 'LEAD',
        confidenceLevel: 'LOW',
        requirementsMet: false,
        draftResponse: 'Hi there, I have attached our detailed pricing guide and contract terms as requested.'
      };
      expect(decideAction(analysis, enabledCategories)).toBe('amber');
    });

    it('returns ignore if category is SPAM, even with HIGH confidence and requirements met', () => {
      const analysis = {
        isActionable: true,
        category: 'SPAM',
        confidenceLevel: 'HIGH',
        requirementsMet: true
      };
      expect(decideAction(analysis, enabledCategories)).toBe('ignore');
    });

    it('returns ignore if category is NEWSLETTER', () => {
      const analysis = {
        isActionable: true,
        category: 'NEWSLETTER',
        confidenceLevel: 'LOW',
        requirementsMet: false
      };
      expect(decideAction(analysis, enabledCategories)).toBe('ignore');
    });
  });
});
