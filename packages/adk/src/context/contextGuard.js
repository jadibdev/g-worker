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
   * @param {string[]} fileIds List of file IDs attached to the response
   */
  async processResponse(userId, activity, userInput, fileIds = []) {
    const client = await this.store.getClient(userId);
    
    // Get file names for context
    const attachedFileNames = (client.cabinet || [])
      .filter(f => fileIds.includes(f.id))
      .map(f => f.name);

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
${activity.body || "No body content available."}

[PENDING REQUIREMENTS]
${(activity.requirements || []).join(', ')}

[USER RESPONSE]
${userInput}

[ATTACHED FILES]
${attachedFileNames.length > 0 ? attachedFileNames.join(', ') : "No files attached."}

INSTRUCTION: 
Review the USER RESPONSE and ATTACHED FILES against the PENDING REQUIREMENTS and the ORIGINAL EMAIL.
If the user's response or the attached files satisfy the requirements (e.g. if Jessica asked for a 'Case Study' and the user attached 'SALES_CASE_STUDY.md'), set requirementsMet to true.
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
