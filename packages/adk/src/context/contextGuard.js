import { PromptAssembler } from './promptAssembler.js';

/**
 * ContextGuard manages the rigorous multi-turn collection of missing information.
 * It ensures the AI doesn't "guess" when requirements are still pending.
 */
export class ContextGuard {
  constructor(geminiClient, clientStore, cabinetStore) {
    this.gemini = geminiClient;
    this.store = clientStore;
    this.cabinet = cabinetStore;
  }

  /**
   * Validates if the user's latest input satisfies the pending requirements.
   * @param {string} userId
   * @param {Object} activity The activity containing pending requirements
   * @param {string} userInput The text provided by the user
   * @param {string[]} fileIds List of file IDs attached to the response
   */
  async processResponse(client, activity, userInput, fileIds = []) {
    // Get attached files from the cabinet
    const populatedCabinet = await this.store.getFilesFromRegistry(client.id, client.cabinet || []);
    const attachedFiles = populatedCabinet.filter(f => fileIds.includes(f.id));
    const attachedFileNames = attachedFiles.map(f => f.name);

    let attachedFilesContext = "";
    if (this.cabinet && attachedFiles.length > 0) {
      for (const file of attachedFiles) {
        try {
          const buffer = await this.cabinet.downloadFile(client.id, file.storageName);
          if (buffer) {
            let text = "";
            const ext = file.name.split('.').pop().toLowerCase();
            
            // Only extract text from known plaintext extensions to avoid dumping binary gibberish to LLM
            if (['txt', 'md', 'csv', 'json'].includes(ext)) {
               if (buffer.length >= 2 && ((buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff))) {
                 text = buffer.toString('utf16le');
               } else {
                 text = buffer.toString('utf8');
               }
               // Basic check for binary gibberish if it's not a text file
               if (!/[^\x00-\x7F\xA0-\xFF\u0100-\uFFFF]/.test(text.substring(0, 500))) {
                 // Keep the text
               } else {
                 text = "[Binary file content omitted - cannot be read by text parser]";
               }
            } else {
               text = `[File attached: ${file.name}, but content is binary (e.g. PDF/Image) and cannot be read directly. Assume it was provided.]`;
            }
            
            // Limit text size
            text = text.substring(0, 10000);
            attachedFilesContext += `\n--- CONTENT OF ${file.name} ---\n${text}\n---------------------------\n`;
          }
        } catch (e) {
          console.error("Failed to read cabinet file", e);
        }
      }
    }

    const allContextResponses = [...(activity.contextHistory || []), userInput].filter(Boolean);

    // We assemble a specific prompt that focuses on VALIDATION
    const validationPrompt = PromptAssembler.assemble({
      userName: client.name,
      businessContext: client.businessContext,
      learnedRules: client.learnedRules,
      email: {
        sender: activity.sender,
        subject: activity.subject,
        attachments: activity.attachments || [],
        body: `
[ORIGINAL EMAIL]
${activity.body || "No body content available."}

[PENDING REQUIREMENTS]
${(activity.requirements || []).join(', ')}

[PREVIOUS AI MESSAGE]
${activity.missingContext || "None"}

[PREVIOUS PROPOSED DRAFT]
${activity.draftBody || "None"}

[ALL CONTEXT PROVIDED BY USER FOR THIS EMAIL]
${allContextResponses.map((res, i) => `Turn ${i + 1}: ${res}`).join('\n')}

[ATTACHED FILES AND CONTENTS]
${attachedFilesContext ? attachedFilesContext : (attachedFileNames.length > 0 ? attachedFileNames.join(', ') : "No files attached.")}

INSTRUCTION: 
Review the USER RESPONSE and ATTACHED FILES against the PENDING REQUIREMENTS and the ORIGINAL EMAIL.
1. If the user's response or the attached files satisfy the requirements, first VERIFY the contents of the attached files (provided above). If an attached file appears to be a blank template, has missing values (e.g. '$/hr' with no dollar amount), is full of placeholders, or is corrupted, DO NOT set requirementsMet to true. Instead, set requirementsMet to false, list the file as a remaining requirement, and in 'missingContext' politely push back (e.g., "You attached the RATES document, but it looks like a blank template missing the actual prices. Could you provide the updated version?").
If the file contents are complete and satisfy the requirement, set requirementsMet to true, and FULLY DRAFT the email in 'draftResponse' using the original email and the new context.
2. If the user gives an explicit instruction to bypass or handle the missing requirement (e.g. "tell them I'll send it tomorrow", "ignore that part"), check the PREVIOUS AI MESSAGE:
   - If the PREVIOUS AI MESSAGE was already asking for confirmation to proceed (e.g., "Do you still want me to proceed?"), and the user confirms (e.g. "yes", "proceed", "do it"), consider the requirement OVERRIDDEN. Set requirementsMet to true, and FULLY DRAFT the email in 'draftResponse' using their instruction. If the user explicitly approved the PREVIOUS PROPOSED DRAFT (e.g. "looks good", "send it"), you MUST output the exact PREVIOUS PROPOSED DRAFT in 'draftResponse', incorporating any minor tweaks they requested.
   - If the PREVIOUS AI MESSAGE was NOT asking for confirmation, set requirementsMet to false, and in 'missingContext', explicitly ask for confirmation: "You mentioned [X]. Do you still want me to proceed and draft this without it?"
   - CRITICAL: If you are setting requirementsMet to false to ask for confirmation, your 'missingContext' MUST end with the exact question: "Do you still want me to proceed and draft this without it?" DO NOT state that you have already drafted the email, because the system will halt and wait for the user.
3. If items are still missing and the user did NOT give an instruction to bypass them, set requirementsMet to false and list the remaining items in 'requirements'. Address the user in 'missingContext' to explain what you need.
`
      },
      cabinet: populatedCabinet || []
    });

    const analysis = await this.gemini.draftEmailWithContext(validationPrompt);
    
    return {
      isComplete: analysis.requirementsMet,
      isTransient: analysis.isTransient,
      remaining: analysis.requirements || [],
      analysis: analysis // Includes draftResponse if complete
    };
  }
}
