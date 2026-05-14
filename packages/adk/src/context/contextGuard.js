import { PromptAssembler } from './promptAssembler.js';

/**
 * ContextGuard manages the rigorous multi-turn collection of missing information.
 * It ensures the AI doesn't "guess" when requirements are still pending.
 */
export class ContextGuard {
  constructor(geminiClient, clientStore) {
    this.gemini = geminiClient;
    this.store = clientStore;
  }

  /**
   * Validates if the user's latest input satisfies the pending requirements.
   * @param {string} userId
   * @param {Object} activity The activity containing pending requirements
   * @param {string} userInput The text provided by the user
   */
  async processResponse(userId, activity, userInput) {
    const client = await this.store.getClient(userId);
    
    // We assemble a specific prompt that focuses on VALIDATION
    const validationPrompt = PromptAssembler.assemble({
      userName: client.name,
      businessContext: client.businessContext,
      learnedRules: client.learnedRules,
      email: {
        sender: activity.sender,
        subject: activity.subject,
        body: `
[ORIGINAL EMAIL]
${activity.body}

[PENDING REQUIREMENTS]
${(activity.requirements || []).join(', ')}

[USER RESPONSE]
${userInput}

INSTRUCTION: 
Review the USER RESPONSE against the PENDING REQUIREMENTS and the ORIGINAL EMAIL.
If the user's response satisfies ALL requirements (or they said to 'skip/send'), set requirementsMet to true.
If items are still missing, set requirementsMet to false and list ONLY the remaining items in 'requirements'.
Address the user directly in 'missingContext' to explain what you still need.
`
      },
      cabinet: client.cabinet || []
    });

    const analysis = await this.gemini.analyzeEmailWithContext(validationPrompt);
    
    return {
      isComplete: analysis.requirementsMet,
      isTransient: analysis.isTransient,
      remaining: analysis.requirements || [],
      analysis: analysis // Includes draftResponse if complete
    };
  }
}
