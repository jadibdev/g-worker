import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.NODE_ENV = 'test';

import { recordDemo, createRecordingGmail } from '../lib/demoRecorder.js';
import { createPlaceholderAI } from '../lib/demoPlaceholderAI.js';

const DEMO = fileURLToPath(new URL('../../../packages/dashboard/demo/', import.meta.url));
const scenario = JSON.parse(fs.readFileSync(`${DEMO}scenario.json`, 'utf8'));
const committed = JSON.parse(fs.readFileSync(`${DEMO}fixtures.json`, 'utf8'));

const record = (ai = createPlaceholderAI()) =>
  recordDemo({
    scenario,
    cabinetDir: `${DEMO}cabinet`,
    ai,
    models: { fast: 'placeholder', smart: 'placeholder' },
    provider: 'placeholder',
    recordedAt: '2026-12-13',
    placeholder: true,
  });

/** Timings are the one thing that differs between runs. */
const withoutTimings = (value) => JSON.parse(JSON.stringify(value, (key, v) => (key === 'ms' ? undefined : v)));

describe('demo recorder (scripts/record-demo.js)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('runs every scripted email through processEmail and records each outcome with a trace', async () => {
    const fixtures = await record();

    expect(fixtures.summary).toEqual([
      { emailId: 'msg-lead', role: 'lead', action: 'draft' },
      { emailId: 'msg-support', role: 'support', action: 'draft' },
      { emailId: 'msg-rates', role: 'rates-missing-context', action: 'amber' },
      { emailId: 'msg-injection', role: 'prompt-injection', action: 'amber' },
      { emailId: 'msg-newsletter', role: 'newsletter', action: 'ignore' },
      { emailId: 'msg-warranty', role: 'warranty', action: 'draft' },
    ]);
    // One card per email, newest first, each with the pipeline's own trace.
    expect(fixtures.activities.map((a) => a.emailId)).toEqual(scenario.emails.map((e) => e.id).reverse());
    for (const activity of fixtures.activities) {
      expect(activity.trace.version).toBe(1);
      expect(activity.trace.steps.at(-1).kind).toBe('decision');
    }
    const byEmail = Object.fromEntries(fixtures.activities.map((a) => [a.emailId, a]));
    expect(byEmail['msg-lead'].attachments).toEqual(['Oasis_Pricing_Guide_2026.md']);
    expect(byEmail['msg-injection'].trace.steps.find((s) => s.kind === 'judge').output).toMatchObject({ cleared: false });
    expect(byEmail['msg-newsletter']).toMatchObject({ id: 'ignored_thread-msg-newsletter_msg-newsletter', category: 'NEWSLETTER' });
    expect(byEmail['msg-newsletter'].trace.steps.map((s) => s.kind)).toEqual(['triage', 'decision']);
  });

  it('records every suggested answer to the Amber card as a redraft with its own trace', async () => {
    const fixtures = await record();
    const answers = fixtures.amberAnswers['amber_thread-msg-rates'];
    expect(answers.map((a) => a.id)).toEqual(['rates-both', 'rates-residential-only', 'rates-call-monday']);
    for (const answer of answers) {
      expect(answer.text).toBe(scenario.emails[2].suggestedAnswers.find((s) => s.id === answer.id).text);
      expect(answer.outcome.action).toBe('draft');
      expect(answer.outcome.activity).toMatchObject({ threadId: 'thread-msg-rates', contextHistory: [answer.text] });
      expect(answer.outcome.activity.draftBody).toContain('Morgan');
      expect(answer.outcome.activity.trace.steps.map((s) => s.kind)).toEqual(['context', 'draft', 'decision']);
    }
  });

  it('labels the run and counts the model calls', async () => {
    const fixtures = await record();
    expect(fixtures).toMatchObject({ version: 1, placeholder: true, notice: expect.stringMatching(/^Placeholder, not a recorded run/) });
    expect(fixtures.recording).toMatchObject({
      provider: 'placeholder',
      recordedAt: '2026-12-13',
      modelCalls: 18,
      modelCallsByOperation: { triageEmail: 6, draftEmailWithContext: 8, evaluateDraft: 4 },
    });
  });

  it('is deterministic apart from model output and timings', async () => {
    expect(withoutTimings(await record())).toEqual(withoutTimings(await record()));
  });

  it('never sends: the fake Gmail has no send method', () => {
    const gmail = createRecordingGmail();
    expect(gmail.users.drafts.send).toBeUndefined();
    expect(gmail.users.messages.send).toBeUndefined();
  });

  it('the committed fixtures are current: a placeholder matches a fresh run, a recording has the same shape', async () => {
    const fresh = await record();
    if (committed.placeholder) {
      expect(withoutTimings(committed)).toEqual(withoutTimings(fresh));
    } else {
      expect(committed.version).toBe(fresh.version);
      expect(committed.activities.map((a) => a.emailId)).toEqual(fresh.activities.map((a) => a.emailId));
      expect(Object.keys(committed.amberAnswers).length).toBeGreaterThan(0);
    }
  });
});
