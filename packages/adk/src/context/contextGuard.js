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
  async processResponse(client, activity, userInput, fileIds = []) {
    // Get file names for context
    const attachedFileNames = (client.cabinet || [])
      .filter(f => fileIds.includes(f.id))
      .map(f => f.name);

    const allContextResponses = [...(activity.contextHistory || []), userInput].filter(Boolean);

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

[PREVIOUS AI MESSAGE]
${activity.missingContext || "None"}

[ALL CONTEXT PROVIDED BY USER FOR THIS EMAIL]
${allContextResponses.map((res, i) => `Turn ${i + 1}: ${res}`).join('\n')}

[ATTACHED FILES]
${attachedFileNames.length > 0 ? attachedFileNames.join(', ') : "No files attached."}

INSTRUCTION: 
Review the USER RESPONSE and ATTACHED FILES against the PENDING REQUIREMENTS and the ORIGINAL EMAIL.
1. If the user's response or the attached files strictly satisfy the requirements (e.g. if Jessica asked for a 'Case Study' and the user attached 'SALES_CASE_STUDY.md'), set requirementsMet to true, and FULLY DRAFT the email in 'draftResponse' using the original email and the new context.
2. If the user gives an explicit instruction to bypass or handle the missing requirement (e.g. "tell them I'll send it tomorrow", "ignore that part"), check the PREVIOUS AI MESSAGE:
   - If the PREVIOUS AI MESSAGE was already asking for confirmation to proceed (e.g., "Do you still want me to proceed?"), and the user confirms (e.g. "yes", "proceed", "do it"), consider the requirement OVERRIDDEN. Set requirementsMet to true, and FULLY DRAFT the email in 'draftResponse' using their instruction.
   - If the PREVIOUS AI MESSAGE was NOT asking for confirmation, set requirementsMet to false, and in 'missingContext', explicitly ask for confirmation: "You mentioned [X]. Do you still want me to proceed and draft this without it?"
   - CRITICAL: If you are setting requirementsMet to false to ask for confirmation, your 'missingContext' MUST end with the exact question: "Do you still want me to proceed and draft this without it?" DO NOT state that you have already drafted the email, because the system will halt and wait for the user.
3. If items are still missing and the user did NOT give an instruction to bypass them, set requirementsMet to false and list the remaining items in 'requirements'. Address the user in 'missingContext' to explain what you need.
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
