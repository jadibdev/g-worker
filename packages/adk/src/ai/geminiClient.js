import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export class GeminiClient {
  constructor() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("Missing GEMINI_API_KEY in .env");
    }
    this.genAI = new GoogleGenerativeAI(apiKey);
    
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
          description: "If actionable, draft a professional, concise reply written directly from the perspective of Sam. Use 'I' and sign off as Sam. If not actionable, leave empty.",
        }
      },
      required: ["category", "isActionable", "priority"],
    };

    this.model = this.genAI.getGenerativeModel({
      model: "gemini-2.0-flash",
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
   */
  async analyzeEmail(sender, subject, body) {
    const prompt = `
      You are an elite AI managing Sam's inbox. 
      Analyze the following email and categorize it. If a reply is needed, draft it directly as Sam.
      
      From: ${sender}
      Subject: ${subject}
      Body:
      ${body}
    `;

    const result = await this.model.generateContent(prompt);
    return JSON.parse(result.response.text());
  }
}
