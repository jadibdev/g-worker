import { z } from 'zod';

/**
 * Structured-output schemas for every AI operation (spec §5.5).
 *
 * Field names, required/optional split and description text are carried over
 * verbatim from the Vertex-era JSON schemas, because the descriptions are part
 * of the prompt the model sees. The zod schemas are the source of truth; the
 * `*Schema` JSON Schema exports below are derived from them for callers and
 * tests that inspect the contract.
 *
 * Kept browser-safe: zod only, no Node imports.
 */

export const triageZod = z.object({
  category: z.string().describe('LEAD | SUPPORT | INQUIRY | NEWSLETTER | INTERNAL | SPAM'),
  isActionable: z.boolean().describe('True if email requires a reply'),
  priority: z.string().describe('HIGH, MEDIUM, or LOW'),
  senderIntent: z.string().describe('Brief summary of what the sender wants'),
});

export const draftZod = z.object({
  category: z
    .string()
    .describe(
      'Categorize the email. Use: LEAD (sales/ops), SUPPORT (help/bugs), INQUIRY (general questions/info needed), NEWSLETTER, INTERNAL, or SPAM.',
    ),
  isActionable: z
    .boolean()
    .describe(
      "True if the email requires a reply, False if it is a newsletter, system notification, spam, or a 'thank you' requiring no follow-up.",
    ),
  priority: z.string().describe('HIGH, MEDIUM, or LOW'),
  draftResponse: z
    .string()
    .describe(
      "If actionable, draft a professional, concise reply. IMPORTANT: When greeting the sender, do NOT use their raw display name or full company name. Extract a human first name if obvious, otherwise use 'Hi there,'. Never state 'I have attached my resume' if missing from THE CABINET. NEVER offer calendar availability unless explicitly asked. NO blank lines between the sign-off and the name. NEVER invent initials or names. Even if confidenceLevel is LOW, if you propose a solution that involves replying to the sender (e.g. asking for clarification or a discovery call), you MUST provide that proposed reply in this field. You MUST write the actual email text for the proposed reply in this field. Do not leave it empty and do not output null.",
    ),
  confidenceLevel: z
    .string()
    .describe(
      'MUST be LOW if the email asks for a specific capability, a rate/price, availability, or a specific file NOT explicitly covered in context or THE CABINET. HIGH only if you have all necessary facts.',
    ),
  missingContext: z
    .string()
    .describe(
      "MUST BE PROVIDED. If confidenceLevel is LOW, explain exactly what info or FILE you need from the dashboard operator. If HIGH, output an empty string. CRITICAL: Refer to the external person in the third person as 'the sender', 'the client', or by name. NEVER refer to them as 'you'. Address the dashboard operator as 'you'.",
    ),
  requirements: z.array(z.string()).optional(),
  requirementsMet: z.boolean(),
  attachment_uuids: z.array(z.string()).optional(),
  isTransient: z.boolean(),
});

export const contextZod = z.object({
  businessDescription: z.string(),
  role: z.string(),
  signOff: z.string().optional(),
  commonTopics: z.array(z.string()).optional(),
  keyInstructions: z.array(z.string()).optional(),
  businessName: z.string().optional(),
  industry: z.string().optional(),
  confidenceScore: z.string(),
});

export const ruleZod = z.object({
  generalizedRule: z.string(),
});

export const enrichZod = z.object({
  businessName: z.string(),
  businessDescription: z.string(),
  industry: z.string(),
});

export const evalZod = z.object({
  cleared: z.boolean().describe('True if the draft passes all checks.'),
  score: z.number().int().describe('Score from 0 to 100.'),
  critique: z.string().describe('If failed, detailed reason why.'),
  failed_rubric: z
    .string()
    .optional()
    .describe('The rubric that failed (e.g. Faithfulness, Tone, Relevance, Attachments).'),
  retryable: z
    .boolean()
    .describe('True if a rewrite could fix this (e.g. Tone). False for hallucinations/Faithfulness.'),
});

// Typed as zod's core `$ZodType`, not the classic `z.ZodType`: checking a
// concrete ZodObject against `z.ZodType` costs tsc ~25k type instantiations per
// call site, which pushed the dashboard's `next build` type-check out of memory.
/** JSON Schema view of a zod schema, without the `$schema` header. */
function jsonSchemaOf(schema: z.core.$ZodType): Record<string, any> {
  const { $schema: _omit, ...rest } = z.toJSONSchema(schema) as Record<string, any>;
  return rest;
}

// JSON Schema exports kept under the old names (callers and contract tests read
// `draftSchema.properties` / `.required`).
export const triageSchema = jsonSchemaOf(triageZod);
export const draftSchema = jsonSchemaOf(draftZod);
export const contextSchema = jsonSchemaOf(contextZod);
export const ruleSchema = jsonSchemaOf(ruleZod);
export const enrichSchema = jsonSchemaOf(enrichZod);
export const evalSchema = jsonSchemaOf(evalZod);
