import type { PipelineTrace } from '@plaintextops/adk/services';

/** Typed against the worker's contract, so a change there breaks these tests. */
export const trace: PipelineTrace = {
  version: 1,
  model: { fast: 'fast-model', smart: 'smart-model' },
  steps: [
    {
      kind: 'triage',
      ms: 210,
      output: { category: 'lead', isActionable: true, priority: 'high', senderIntent: 'Wants a quote' },
    },
    { kind: 'context', ms: 15, cabinetFiles: ['pricing.pdf', 'warranty.md'], rulesApplied: 3, promptChars: 12345 },
    {
      kind: 'draft',
      ms: 2400,
      attempt: 1,
      output: {
        category: 'lead',
        isActionable: true,
        priority: 'high',
        draftResponse: 'First draft text',
        confidenceLevel: 'MEDIUM',
        missingContext: null,
        requirements: ['Price list'],
        requirementsMet: false,
        attachment_uuids: ['file_1'],
        isTransient: false,
      },
    },
    {
      kind: 'judge',
      ms: 900,
      attempt: 1,
      output: { cleared: false, score: 2, critique: 'Invents a discount', failed_rubric: 'Faithfulness', retryable: true },
    },
    { kind: 'judge', ms: 850, attempt: 2, output: { cleared: true, score: 5, critique: 'Good', retryable: false } },
    { kind: 'decision', action: 'draft', reason: 'Confident enough to draft.' },
  ],
};
