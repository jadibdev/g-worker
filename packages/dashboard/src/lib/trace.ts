/**
 * Reads a stored `activities.trace` (spec §6.3) for display. The value comes
 * from the database and may be missing, partial, or written by an older or
 * newer worker, so nothing about its shape is assumed: wrong or absent fields
 * become `undefined`, and unknown steps are kept by name only.
 */

export interface TriageView {
  category?: string;
  isActionable?: boolean;
  priority?: string;
  senderIntent?: string;
}

export interface DraftView {
  category?: string;
  priority?: string;
  isActionable?: boolean;
  confidenceLevel?: string;
  requirementsMet?: boolean;
  isTransient?: boolean;
  missingContext?: string;
  requirements: string[];
  attachmentIds: string[];
  draftResponse?: string;
}

export interface JudgeView {
  cleared?: boolean;
  score?: number;
  critique?: string;
  failedRubric?: string;
  retryable?: boolean;
}

export type TraceStepView = { ms?: number } & (
  | { kind: 'triage'; output: TriageView }
  | { kind: 'context'; cabinetFiles: string[]; rulesApplied?: number; promptChars?: number }
  | { kind: 'draft'; attempt?: number; output: DraftView }
  | { kind: 'judge'; attempt?: number; output: JudgeView }
  | { kind: 'decision'; action?: string; reason?: string }
  | { kind: 'unknown'; name?: string }
);

export interface TraceView {
  /** False when a different format wrote it, so parts may be missing. */
  knownVersion: boolean;
  fastModel?: string;
  smartModel?: string;
  steps: TraceStepView[];
}

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => str(x) !== undefined) : []);

function parseStep(raw: unknown): TraceStepView {
  const step = obj(raw);
  const output = obj(step.output);
  const ms = num(step.ms);
  switch (step.kind) {
    case 'triage':
      return {
        kind: 'triage',
        ms,
        output: {
          category: str(output.category),
          isActionable: bool(output.isActionable),
          priority: str(output.priority),
          senderIntent: str(output.senderIntent),
        },
      };
    case 'context':
      return {
        kind: 'context',
        ms,
        cabinetFiles: strings(step.cabinetFiles),
        rulesApplied: num(step.rulesApplied),
        promptChars: num(step.promptChars),
      };
    case 'draft':
      return {
        kind: 'draft',
        ms,
        attempt: num(step.attempt),
        output: {
          category: str(output.category),
          priority: str(output.priority),
          isActionable: bool(output.isActionable),
          confidenceLevel: str(output.confidenceLevel),
          requirementsMet: bool(output.requirementsMet),
          isTransient: bool(output.isTransient),
          missingContext: str(output.missingContext),
          requirements: strings(output.requirements),
          attachmentIds: strings(output.attachment_uuids),
          draftResponse: str(output.draftResponse),
        },
      };
    case 'judge':
      return {
        kind: 'judge',
        ms,
        attempt: num(step.attempt),
        output: {
          cleared: bool(output.cleared),
          score: num(output.score),
          critique: str(output.critique),
          failedRubric: str(output.failed_rubric),
          retryable: bool(output.retryable),
        },
      };
    case 'decision':
      return { kind: 'decision', ms, action: str(step.action), reason: str(step.reason) };
    default:
      return { kind: 'unknown', ms, name: str(step.kind) };
  }
}

/** `null` when there is nothing to show. */
export function parseTrace(raw: unknown): TraceView | null {
  const trace = obj(raw);
  const model = obj(trace.model);
  const fastModel = str(model.fast);
  const smartModel = str(model.smart);
  const steps = Array.isArray(trace.steps) ? trace.steps.map(parseStep) : [];
  if (steps.length === 0 && !fastModel && !smartModel) return null;
  return { knownVersion: trace.version === 1, fastModel, smartModel, steps };
}
