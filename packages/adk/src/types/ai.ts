/**
 * LLM operations contract (spec §5.5), implemented by `AISdkClient`
 * (`src/ai/aiClient.ts`) on the Vercel AI SDK for any BYOK provider.
 *
 * Result types mirror the zod schemas in `src/ai/schemas.ts`. On a
 * provider or schema failure every method resolves a safe-failure value rather
 * than throwing.
 */

export interface TriageResult {
  category: string;
  isActionable: boolean;
  priority: string;
  senderIntent: string;
}

export interface DraftResult {
  category: string;
  isActionable: boolean;
  priority: string;
  draftResponse?: string | null;
  confidenceLevel: string;
  missingContext: string | null;
  requirements?: string[];
  requirementsMet: boolean;
  attachment_uuids?: string[];
  isTransient: boolean;
}

export interface BusinessContextResult {
  businessDescription: string;
  role: string;
  signOff?: string;
  commonTopics?: string[];
  keyInstructions?: string[];
  businessName?: string;
  industry?: string;
  confidenceScore: string;
}

export interface EvalResult {
  cleared: boolean;
  score: number;
  critique: string;
  failed_rubric?: string;
  retryable: boolean;
}

export interface EvaluateDraftInput {
  originalEmail: string;
  draftResponse: string;
  context: string;
  attachments: string[];
}

export interface AIClient {
  /** Fast tier. */
  triageEmail(prompt: string): Promise<TriageResult>;
  /** Smart tier. String `"null"` values in the model output are normalised to `null`. */
  draftEmailWithContext(prompt: string): Promise<DraftResult>;
  /** Fast tier. */
  inferBusinessContext(messages: string[]): Promise<BusinessContextResult>;
  /** Fast tier. Resolves `null` when no rule could be produced. */
  generalizeRule(prompt: string): Promise<string | null>;
  /** Smart tier (the judge). */
  evaluateDraft(input: EvaluateDraftInput): Promise<EvalResult>;
  /** Fast tier, needs file input. Resolves `""` on failure or when unsupported. */
  ocrDocument(base64Data: string, mimeType: string): Promise<string>;
}

export interface EnrichResult {
  businessName: string;
  businessDescription: string;
  industry: string;
}

/**
 * @deprecated `LeadEnricher.researchDomain` is cut by decision O3 (P6). Keep it
 * on the P4 client only until P6 has removed `LeadEnricher`.
 */
export interface LegacyAIMethods {
  researchDomain(prompt: string): Promise<EnrichResult>;
}
