import { VertexAI, SchemaType } from '@google-cloud/vertexai';

export class GeminiClient {
  constructor() {
    const projectId = process.env.GOOGLE_CLOUD_PROJECT;
    const location = process.env.GOOGLE_CLOUD_LOCATION || 'us-central1';

    if (!projectId) {
      throw new Error("Missing GOOGLE_CLOUD_PROJECT in .env. Vertex AI requires a Google Cloud Project ID.");
    }
    
    // Initialize Vertex AI
    this.vertexAI = new VertexAI({ project: projectId, location: location });
    
    // We define a strict JSON schema for our email categorization
    const responseSchema = {
      type: SchemaType.OBJECT,
      properties: {
        category: {
          type: SchemaType.STRING,
          description: "Categorize the email. e.g. LEAD, NEWSLETTER, SPAM, INQUIRY, SUPPORT, INTERNAL",
        },
        isActionable: {
          type: SchemaType.BOOLEAN,
          description: "True if this email requires a human or agent to respond to it.",
        },
        priority: {
          type: SchemaType.STRING,
          description: "HIGH, MEDIUM, or LOW",
        },
        draftResponse: {
          type: SchemaType.STRING,
          description: "If actionable, draft a professional, concise reply written directly from the perspective of the user. Use 'I' and sign off as the user. If not actionable, leave empty.",
        }
      },
      required: ["category", "isActionable", "priority"],
    };

    this.model = this.vertexAI.getGenerativeModel({
      model: "gemini-2.0-flash", // Vertex supports this exact model name
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: responseSchema,
      }
    });
  }

  /**
   * Analyzes an email and returns structured JSON
   * @param {string} sender 
   * @param {string} subject 
   * @param {string} body 
   * @param {string} userName The name of the user to draft the reply as
   */
  async analyzeEmail(sender, subject, body, userName = "The User", tone = "Professional & Warm", allowedCategories = "") {
    const categoriesInstruction = allowedCategories 
      ? `The user has explicitly allowed you to draft replies ONLY for these categories: ${allowedCategories}. If the email belongs to another category, set isActionable to false.`
      : '';

    const prompt = `
      You are an elite AI managing ${userName}'s inbox. 
      Analyze the following email and categorize it. If a reply is needed, draft it directly as ${userName} with a "${tone}" tone.
      ${categoriesInstruction}
      
      From: ${sender}
      Subject: ${subject}
      Body:
      ${body}
    `;

    try {
      const result = await this.model.generateContent(prompt);
      const response = result.response;
      
      // Extract text safely from Vertex AI response
      const text = response.candidates[0].content.parts[0].text;
      return JSON.parse(text);
      
    } catch (e) {
      console.error("[VertexAI Error] Failed to generate or parse content:", e.message);
      // Return a safe fallback so the agent doesn't crash
      return {
        category: "UNKNOWN",
        isActionable: false,
        priority: "LOW",
        draftResponse: ""
      };
    }
  }
}
