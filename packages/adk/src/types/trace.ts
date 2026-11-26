import type { DraftResult, EvalResult, TriageResult } from './ai.ts';

/**
 * Structured record of one `processEmail` run (spec §6.3), stored as
 * `activities.trace`. It never holds raw prompts or raw email bodies.
 * Emitted from P5; rendered by the dashboard "Why?" panel in P7.
 */
export type PipelineTraceStep =
  | { kind: 'triage'; ms: number; output: TriageResult }
  | { kind: 'context'; ms: number; cabinetFiles: string[]; rulesApplied: number; promptChars: number }
  | { kind: 'draft'; ms: number; attempt: number; output: DraftResult }
  | { kind: 'judge'; ms: number; attempt: number; output: EvalResult }
  | { kind: 'decision'; action: 'draft' | 'amber' | 'ignore'; reason: string };

export type PipelineTrace = {
  version: 1;
  model: { fast: string; smart: string };
  steps: PipelineTraceStep[];
};
