export class CorrectionProcessor {
  /**
   * @param {import('../types/ai.ts').AIClient} ai The AI client from `createServices`.
   */
  constructor(ai) {
    if (!ai) throw new Error('CorrectionProcessor requires an AI client (services.ai).');
    this.gemini = ai;
  }

  /**
   * Generalizes a user's correction into a reusable rule.
   * @param {string} feedback The user's raw feedback (e.g., "I forgot to mention the 10% discount")
   * @param {Object} context Context about the activity (category, description, etc.)
   */
  async generalize(feedback, context = {}) {
    const prompt = `
      The user provided feedback on an AI-generated email draft.
      
      USER FEEDBACK: "${feedback}"
      EMAIL CATEGORY: ${context.category || 'Unknown'}
      EMAIL DESCRIPTION: ${context.description || 'Unknown'}
      
      TASK:
      Generate a concise, reusable rule that can be applied to future emails of this type. 
      The rule should be a single instruction written in the third person.
      Avoid referencing the specific email thread; instead, generalize the principle.
      
      Example:
      Feedback: "Should have mentioned the summer discount — 15% off through August"
      Rule: "When drafting replies about pricing or quotes, always mention the current summer discount: 15% off through August 2026."
    `;

    try {
      const generalizedRule = await this.gemini.generalizeRule(prompt);
      return generalizedRule || feedback;
    } catch (error) {
      console.error("[CorrectionProcessor] Failed to generalize rule:", error.message);
      return feedback; // Fallback to raw feedback
    }
  }
}
