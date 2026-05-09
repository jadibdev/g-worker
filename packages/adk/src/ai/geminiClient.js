import { VertexAI } from '@google-cloud/vertexai';

export class GeminiClient {
  constructor() {
    const projectId = process.env.GOOGLE_CLOUD_PROJECT;
    const location = process.env.GOOGLE_CLOUD_LOCATION || 'us-central1';

    if (!projectId) {
      throw new Error("Missing GOOGLE_CLOUD_PROJECT in .env.");
    }
    
    this.vertexAI = new VertexAI({ project: projectId, location: location });
    
    // We define a strict JSON schema for our email categorization
    const responseSchema = {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "Categorize the email. Use: LEAD (sales/ops), SUPPORT (help/bugs), INQUIRY (general questions/info needed), NEWSLETTER, INTERNAL, or SPAM.",
        },
        isActionable: {
          type: "boolean",
          description: "True if the email requires a reply or follow-up action from the user.",
        },
        priority: {
          type: "string",
          description: "HIGH, MEDIUM, or LOW",
        },
        draftResponse: {
          type: "string",
          description: "If actionable, draft a professional, concise reply. IMPORTANT: Use professional email formatting with double newlines between the greeting, the body, and the sign-off. If the sign-off rule contains a name, always put that name on a NEW line. Use 'I' and sign off exactly as requested in the user's business context/rules.",
        },
        confidenceLevel: {
          type: "string",
          description: "HIGH if you have enough context to draft a specific, useful reply. LOW if the email references specifics (pricing, timelines, project details, technical specifics) that you don't have context for. Do not draft vague responses — if you would need to write 'I will get back to you' or 'Let me check on that', set this to LOW."
        },
        missingContext: {
          type: "string",
          description: "If confidenceLevel is LOW, explain exactly what information you would need to draft a confident reply. ADDRESS THE USER DIRECTLY using 'you' and 'your'. Be specific: 'I need to know your pricing for residential roofing jobs' not 'I need more information'. Do not refer to the user in the third person."
        }
      },
      required: ["category", "isActionable", "priority", "confidenceLevel"],
    };

    this.model = this.vertexAI.getGenerativeModel({
      model: "gemini-2.5-flash", 
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: responseSchema,
      }
    });

    // Specialized model for business context inference
    const contextSchema = {
      type: "object",
      properties: {
        businessDescription: { type: "string" },
        role: { type: "string" },
        signOff: { type: "string" },
        commonTopics: { type: "array", items: { type: "string" } },
        keyInstructions: { type: "array", items: { type: "string" } },
        businessName: { type: "string" },
        industry: { type: "string" },
        confidenceScore: { 
          type: "string", 
          description: "HIGH if inbox provides clear business context. MEDIUM if partially clear. LOW if inbox is too sparse or personal."
        }
      },
      required: ["businessDescription", "role", "confidenceScore"],
    };

    this.contextModel = this.vertexAI.getGenerativeModel({
      model: "gemini-2.5-flash",
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: contextSchema,
      }
    });

    // Specialized model for rule generalization
    const ruleSchema = {
      type: "object",
      properties: {
        generalizedRule: { type: "string" },
      },
      required: ["generalizedRule"],
    };

    this.ruleModel = this.vertexAI.getGenerativeModel({
      model: "gemini-2.5-flash",
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: ruleSchema,
      }
    });
  }

  /**
   * Analyzes an email with a pre-assembled prompt
   * @param {string} prompt 
   */
  async analyzeEmailWithContext(prompt) {
    try {
      const result = await this.model.generateContent(prompt);
      const response = await result.response;
      return JSON.parse(response.candidates[0].content.parts[0].text);
    } catch (e) {
      console.error("[VertexAI Error] Context-aware analysis failed:", e.message);
      return {
        category: "UNKNOWN",
        isActionable: false,
        priority: "LOW",
        draftResponse: "",
        confidenceLevel: "LOW",
        missingContext: "Analysis failed due to a technical error."
      };
    }
  }

  /**
   * Infers business context from a set of sample emails
   * @param {string[]} messages Array of email message bodies
   */
  async inferBusinessContext(messages) {
    const prompt = `
      Based on these ${messages.length} email samples from this user's inbox, infer their business context.
      
      Emails:
      ${messages.map((m, i) => `--- EMAIL ${i+1} ---\n${m}`).join('\n\n')}
      
      Be concise and accurate. If you can't infer something, leave it empty or use "unknown".
    `;

    try {
      const result = await this.contextModel.generateContent(prompt);
      const response = await result.response;
      return JSON.parse(response.candidates[0].content.parts[0].text);
    } catch (e) {
      console.error("[VertexAI Error] Business inference failed:", e.message);
      return {
        businessDescription: "Unknown",
        role: "Unknown",
        confidenceScore: "LOW"
      };
    }
  }

  /**
   * Generalizes a user's correction into a reusable rule
   * @param {string} prompt 
   */
  async generalizeRule(prompt) {
    try {
      const result = await this.ruleModel.generateContent(prompt);
      const response = await result.response;
      const parsed = JSON.parse(response.candidates[0].content.parts[0].text);
      return parsed.generalizedRule;
    } catch (e) {
      console.error("[VertexAI Error] Rule generalization failed:", e.message);
      return null;
    }
  }
}
