/**
 * Builds the `PipelineTrace` (spec §6.3; type in packages/adk/src/types/trace.ts)
 * that `processEmail` stores as `activities.trace`.
 *
 * The trace records what each stage decided and how long it took. It never
 * holds a raw prompt or the email body: the activity already stores the body,
 * and prompts would make the column large and duplicate the Cabinet text.
 */

/** @typedef {import('@plaintextops/adk/services').PipelineTrace} PipelineTrace */

const TRIAGE_KEYS = ['category', 'isActionable', 'priority', 'senderIntent'];
const DRAFT_KEYS = [
  'category',
  'isActionable',
  'priority',
  'draftResponse',
  'confidenceLevel',
  'missingContext',
  'requirements',
  'requirementsMet',
  'attachment_uuids',
  'isTransient',
];
const EVAL_KEYS = ['cleared', 'score', 'critique', 'failed_rubric', 'retryable'];

/** Copies only the schema fields, so nothing else a model client returns ends up stored. */
function pick(obj, keys) {
  const out = {};
  for (const key of keys) {
    if (obj && obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

export class TraceRecorder {
  /** @param {{ fast?: string, smart?: string }} [models] */
  constructor(models = {}) {
    /** @type {PipelineTrace} */
    this.trace = {
      version: 1,
      model: { fast: models.fast || 'unknown', smart: models.smart || 'unknown' },
      steps: [],
    };
    this.draftAttempts = 0;
    this.judgeAttempts = 0;
  }

  /** Runs `fn`, timing it. Returns its result and the elapsed ms. */
  static async time(fn) {
    const start = performance.now();
    const result = await fn();
    return { result, ms: Math.round(performance.now() - start) };
  }

  triage(ms, output) {
    this.trace.steps.push({ kind: 'triage', ms, output: pick(output, TRIAGE_KEYS) });
  }

  /**
   * @param {number} ms time spent loading context (attachments, Cabinet registry, prompt assembly)
   * @param {{ cabinetFiles: string[], rulesApplied: number, promptChars: number }} info
   */
  context(ms, { cabinetFiles, rulesApplied, promptChars }) {
    this.trace.steps.push({ kind: 'context', ms, cabinetFiles, rulesApplied, promptChars });
  }

  draft(ms, output) {
    this.draftAttempts += 1;
    this.trace.steps.push({ kind: 'draft', ms, attempt: this.draftAttempts, output: pick(output, DRAFT_KEYS) });
  }

  judge(ms, output) {
    this.judgeAttempts += 1;
    this.trace.steps.push({ kind: 'judge', ms, attempt: this.judgeAttempts, output: pick(output, EVAL_KEYS) });
  }

  /** @param {'draft' | 'amber' | 'ignore'} action */
  decision(action, reason) {
    this.trace.steps.push({ kind: 'decision', action, reason });
  }

  /** @returns {PipelineTrace} */
  toJSON() {
    return this.trace;
  }
}
