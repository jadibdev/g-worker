import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

process.env.NODE_ENV = 'test';

import { processEmail } from '../index.js';
import { MemoryStore } from '@plaintextops/adk/services';
import { createFakeGmail, createFakeAI, approvedClient } from './helpers/fakeGmail.js';

const USER = 'owner@example.com';
const models = { fast: 'fast-model', smart: 'smart-model' };

describe('pipeline trace (spec §6.3)', () => {
  let store;
  let fake;
  let ai;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    store = new MemoryStore();
    await store.saveClient(USER, approvedClient({ learnedRules: ['Sign off as Sam', 'Never quote prices'] }));
    fake = createFakeGmail();
    ai = createFakeAI();
  });
  afterEach(() => vi.restoreAllMocks());

  const run = async (email) =>
    processEmail(email, { id: USER, ...(await store.getClientFull(USER)) }, { store, gmail: fake.gmail, gemini: ai, cabinet: {}, models });
  const activityFor = async (id) => (await store.getClientFull(USER)).activities.find((a) => a.emailId === id);

  it('stores a version-1 trace with timed triage, context, draft and judge steps on a draft card', async () => {
    await run(fake.deliver({ id: 'm1', subject: 'Quote please' }));

    const { trace } = await activityFor('m1');
    expect(trace.version).toBe(1);
    expect(trace.model).toEqual(models);
    expect(trace.steps.map((s) => s.kind)).toEqual(['triage', 'context', 'draft', 'judge', 'decision']);
    for (const step of trace.steps.filter((s) => s.kind !== 'decision')) {
      expect(Number.isInteger(step.ms)).toBe(true);
      expect(step.ms).toBeGreaterThanOrEqual(0);
    }
    expect(trace.steps[1]).toMatchObject({ kind: 'context', cabinetFiles: [], rulesApplied: 2 });
    expect(trace.steps[1].promptChars).toBeGreaterThan(0);
    expect(trace.steps[2]).toMatchObject({ attempt: 1, output: { confidenceLevel: 'HIGH' } });
    expect(trace.steps[4]).toEqual({ kind: 'decision', action: 'draft', reason: 'The judge cleared the draft.' });
  });

  it('records both attempts when the judge asks for a revision, and an amber decision when it rejects again', async () => {
    ai.evaluateDraft.mockResolvedValue({ cleared: false, score: 3, critique: 'Invented a price.', failed_rubric: 'Faithfulness', retryable: true });

    await run(fake.deliver({ id: 'm1' }));

    const { trace } = await activityFor('m1');
    expect(trace.steps.map((s) => [s.kind, s.attempt])).toEqual([
      ['triage', undefined],
      ['context', undefined],
      ['draft', 1],
      ['judge', 1],
      ['draft', 2],
      ['judge', 2],
      ['decision', undefined],
    ]);
    expect(trace.steps.at(-1)).toEqual({
      kind: 'decision',
      action: 'amber',
      reason: 'The judge rejected the revised draft too (Faithfulness).',
    });
  });

  it('never stores the prompt or the email body in the trace', async () => {
    const secretBody = 'PRIVATE-BODY-TEXT-123';
    const email = fake.deliver({ id: 'm1' });
    email.snippet = secretBody;
    ai.triageEmail.mockResolvedValue({ category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote', rawPrompt: 'LEAK' });

    await run(email);

    const activity = await activityFor('m1');
    expect(activity.body).toBe(secretBody); // the activity keeps the body...
    const serialized = JSON.stringify(activity.trace);
    expect(serialized).not.toContain(secretBody); // ...the trace doesn't
    expect(serialized).not.toContain('LEAK'); // only schema fields are copied
    expect(serialized).not.toContain('[JUDGE CRITIQUE]');
    expect(serialized).not.toContain('Sign off as Sam'); // rules are counted, not copied
  });

  it('returns the trace for a triaged-out email (no activity is written)', async () => {
    ai.triageEmail.mockResolvedValue({ category: 'NEWSLETTER', isActionable: false, priority: 'LOW', senderIntent: 'promo' });

    const result = await run(fake.deliver({ id: 'm1' }));

    expect(result.action).toBe('ignore');
    expect(result.trace.steps.map((s) => s.kind)).toEqual(['triage', 'decision']);
    expect(await activityFor('m1')).toBeUndefined();
  });

  it('says "unknown" for the models when neither deps nor config name them', async () => {
    const email = fake.deliver({ id: 'm1' });
    const result = await processEmail(email, { id: USER, ...(await store.getClientFull(USER)) }, { store, gmail: fake.gmail, gemini: ai, cabinet: {} });
    expect(result.trace.model).toEqual({ fast: 'unknown', smart: 'unknown' });
  });
});
