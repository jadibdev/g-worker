import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

process.env.NODE_ENV = 'test';

import { processEmail, checkClient } from '../index.js';
import { syncTenant } from '../lib/tenantSync.js';
import { createSyncScheduler } from '../lib/syncScheduler.js';
import { MemoryStore } from '@g-worker/adk/services';
import { createFakeGmail, createFakeAI, approvedClient } from './helpers/fakeGmail.js';

const USER = 'owner@example.com';
const quiet = { log() {}, warn() {}, error() {} };

/** Lets a test hold one message's triage call open. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

describe('syncTenant (spec §6.2)', () => {
  let store;
  let fake;
  let ai;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    fake = createFakeGmail({ pageSize: 2 });
    ai = createFakeAI();
  });
  afterEach(() => vi.restoreAllMocks());

  const deps = (overrides = {}) => ({
    store,
    gmailFor: () => fake.gmail,
    processEmail,
    reconcileDrafts: vi.fn(async () => {}),
    checkClient,
    messageDeps: () => ({ gemini: ai, cabinet: {} }),
    log: quiet,
    ...overrides,
  });
  const sync = (overrides) => syncTenant(USER, deps(overrides));
  const storedHistoryId = async () => (await store.getClientMeta(USER)).historyId;
  /** Makes triage throw for the given message ids (matched on the subject in the prompt). */
  const failTriageFor = (...ids) =>
    ai.triageEmail.mockImplementation(async (prompt) => {
      if (ids.some((id) => prompt.includes(`Subject ${id}`))) throw new Error('model timeout');
      return { category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote' };
    });

  it('first sync without a historyId scans the unread inbox and stores the profile historyId', async () => {
    fake.deliver({ id: 'm1' });
    fake.deliver({ id: 'm2' });
    fake.deliver({ id: 'read', labelIds: ['INBOX'] }); // already read: not picked up

    const result = await sync();

    expect(result).toMatchObject({ status: 'synced', mode: 'inbox', processed: 2, failed: 0, historyAdvanced: true });
    expect(fake.gmail.users.getProfile).toHaveBeenCalledTimes(1);
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(2);
    expect(await storedHistoryId()).toBe(String(fake.state.historyId));
  });

  it('later syncs follow paginated history from the stored historyId', async () => {
    await store.updateWatchStatus(USER, String(fake.state.historyId), undefined);
    for (const id of ['m1', 'm2', 'm3', 'm4', 'm5']) fake.deliver({ id });

    const result = await sync();

    expect(result).toMatchObject({ mode: 'history', candidates: 5, processed: 5, historyAdvanced: true });
    expect(fake.gmail.users.history.list).toHaveBeenCalledTimes(3); // pages of 2
    expect(fake.gmail.users.getProfile).not.toHaveBeenCalled();
    expect(await storedHistoryId()).toBe(String(fake.state.historyId));
  });

  it('falls back to an inbox scan when the stored historyId has expired (404)', async () => {
    await store.updateWatchStatus(USER, '5', undefined);
    fake.state.minHistoryId = 50;
    fake.deliver({ id: 'm1' });

    expect(await sync()).toMatchObject({ mode: 'inbox', processed: 1, historyAdvanced: true });
  });

  it('isolates a failing message: the rest of the batch is processed and historyId holds', async () => {
    const start = String(fake.state.historyId);
    await store.updateWatchStatus(USER, start, undefined);
    for (const id of ['m1', 'm2', 'm3']) fake.deliver({ id });
    failTriageFor('m2');

    const result = await sync();

    expect(result).toMatchObject({ processed: 2, failed: 1, historyAdvanced: false });
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(2);
    expect(await storedHistoryId()).toBe(start);
    expect((await store.getClientFull(USER)).processedMessageIds.sort()).toEqual(['m1', 'm3']);

    // Next pass: only m2 is fetched again, and once it succeeds historyId moves on.
    ai.triageEmail.mockReset().mockResolvedValue({ category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote' });
    fake.gmail.users.messages.get.mockClear();
    const second = await sync();

    expect(second).toMatchObject({ processed: 1, skipped: 2, failed: 0, historyAdvanced: true });
    expect(fake.gmail.users.messages.get.mock.calls.map(([a]) => a.id)).toEqual(['m2']);
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);
  });

  it('a message that always fails is retried 3 times, then skipped so historyId can advance', async () => {
    await store.updateWatchStatus(USER, String(fake.state.historyId), undefined);
    fake.deliver({ id: 'bad' });
    failTriageFor('bad');

    const passes = [];
    for (let i = 0; i < 6; i++) passes.push(await sync());

    expect(passes.map((p) => p.historyAdvanced)).toEqual([false, false, false, false, true, false]);
    expect(ai.triageEmail).toHaveBeenCalledTimes(4); // first attempt + 3 retries
    expect(fake.gmail.users.drafts.create).not.toHaveBeenCalled();
    // UNREAD stays on a message that never completed.
    expect(fake.state.messages.get('bad').labelIds).toContain('UNREAD');
  });

  it('an error fetching one message (Gmail 5xx) does not stop the others', async () => {
    await store.updateWatchStatus(USER, String(fake.state.historyId), undefined);
    for (const id of ['m1', 'm2']) fake.deliver({ id });
    const realGet = fake.gmail.users.messages.get.getMockImplementation();
    fake.gmail.users.messages.get.mockImplementation(async (args) => {
      if (args.id === 'm2') throw Object.assign(new Error('backend error'), { code: 503 });
      return realGet(args);
    });

    expect(await sync()).toMatchObject({ processed: 1, failed: 1, historyAdvanced: false });
  });

  it('a message deleted before it is fetched counts as settled', async () => {
    await store.updateWatchStatus(USER, String(fake.state.historyId), undefined);
    fake.deliver({ id: 'gone' });
    fake.state.messages.delete('gone');

    expect(await sync()).toMatchObject({ processed: 0, skipped: 1, historyAdvanced: true });
  });

  it('skips tenants that fail the client gate without calling Gmail', async () => {
    await store.saveClient(USER, { workerActive: false });
    fake.deliver({ id: 'm1' });

    expect(await sync()).toMatchObject({ status: 'skipped', reason: 'worker switched off' });
    expect(fake.gmail.users.messages.list).not.toHaveBeenCalled();
    expect(fake.gmail.users.history.list).not.toHaveBeenCalled();
  });

  it('releases the tenant lease after a pass, so the next tick can claim it', async () => {
    await sync();
    expect(await store.claimTenantSync(USER, 90)).toBe(true);
  });

  it('keeps the lease when the pass ran past the safe release point', async () => {
    let calls = 0;
    await sync({ now: () => (calls++ === 0 ? 0 : 85_000) }); // finished 85s into a 90s lease
    expect(await store.claimTenantSync(USER, 90)).toBe(false);
  });

  it('stops starting messages once the time budget is spent, and holds historyId', async () => {
    const start = String(fake.state.historyId);
    await store.updateWatchStatus(USER, start, undefined);
    for (const id of ['m1', 'm2', 'm3']) fake.deliver({ id });
    let t = 0;
    const clock = () => t;
    ai.triageEmail.mockImplementation(async () => {
      t += 70_000; // one slow message uses the whole budget
      return { category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote' };
    });

    const result = await sync({ now: clock });

    expect(result).toMatchObject({ processed: 1, deferred: 2, historyAdvanced: false });
    expect(await storedHistoryId()).toBe(start);
  });

  it('lease contention: two workers syncing one tenant at once, only one runs and nothing is drafted twice', async () => {
    await store.updateWatchStatus(USER, String(fake.state.historyId), undefined);
    for (const id of ['m1', 'm2', 'm3']) fake.deliver({ id });
    const gate = deferred();
    ai.triageEmail.mockImplementationOnce(async () => {
      await gate.promise;
      return { category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote' };
    });

    const workerA = sync();
    await vi.waitFor(() => expect(ai.triageEmail).toHaveBeenCalled());
    const workerB = await sync(); // claims while A holds the lease
    gate.resolve();
    const a = await workerA;

    expect(workerB).toEqual({ userId: USER, status: 'busy' });
    expect(a).toMatchObject({ status: 'synced', processed: 3 });
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);

    // Even when the tenant lease has run out (a stuck worker), the message lock stops a double draft.
    await store.releaseTenantSync(USER);
    await store.updateWatchStatus(USER, '100', undefined);
    await sync();
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);
  });

  describe('email allowance (hosted): only a draft or an Amber card uses a slot', () => {
    const meta = async () => store.getClientMeta(USER);
    const used = async () => (await meta()).emailsUsed;
    const deliverN = (n) => Array.from({ length: n }, (_, i) => fake.deliver({ id: `m${i + 1}` }));
    const triageSays = (byId) =>
      ai.triageEmail.mockImplementation(async (prompt) => {
        const id = /Subject (m\d+)/.exec(prompt)?.[1];
        return { category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote', ...(byId[id] ?? {}) };
      });

    it('stops at the allowance: no more email processed, no more model calls, history stays put', async () => {
      await store.saveClient(USER, { emailAllowance: 2 });
      deliverN(4);

      const result = await sync({ enforceAllowance: true });

      expect(result).toMatchObject({ status: 'synced', processed: 2, deferred: 2, allowanceExhausted: true, historyAdvanced: false });
      expect(ai.triageEmail).toHaveBeenCalledTimes(2); // the third is refused before its triage call
      expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(2);
      expect(await used()).toBe(2);
    });

    it('emails that need no reply, and self-sent mail, use no slot', async () => {
      await store.saveClient(USER, { emailAllowance: 1 });
      fake.deliver({ id: 'self', from: 'Me <owner@example.com>' }); // handled first: at the limit every new email is refused up front
      deliverN(3);
      triageSays({ m1: { isActionable: false }, m2: { isActionable: false } }); // the fake lists oldest first

      const result = await sync({ enforceAllowance: true });

      expect(result).toMatchObject({ processed: 4, allowanceExhausted: false });
      expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(1); // m3 only
      expect(ai.draftEmailWithContext).toHaveBeenCalledTimes(1);
      expect(await meta()).toMatchObject({ emailsUsed: 1, emailsTriaged: 3 }); // self-sent never reached triage
    });

    it('an Amber card uses a slot', async () => {
      ai.draftEmailWithContext.mockResolvedValue({
        category: 'LEAD', isActionable: true, priority: 'HIGH', confidenceLevel: 'LOW', requirementsMet: false,
        draftResponse: '', missingContext: 'Need your rates.', attachment_uuids: [], isTransient: false,
      });
      deliverN(1);

      await sync({ enforceAllowance: true });

      expect(fake.gmail.users.drafts.create).not.toHaveBeenCalled();
      expect(await used()).toBe(1);
    });

    it('a newsletter that triage called actionable gets its slot back', async () => {
      deliverN(1);
      triageSays({ m1: { category: 'NEWSLETTER' } });

      await sync({ enforceAllowance: true });

      expect(fake.gmail.users.drafts.create).not.toHaveBeenCalled();
      expect(await used()).toBe(0);
    });

    it('a failed attempt gives its slot back; the retry takes it again, once', async () => {
      await store.saveClient(USER, { emailAllowance: 1 });
      deliverN(1);
      ai.draftEmailWithContext.mockRejectedValueOnce(new Error('model timeout'));

      const first = await sync({ enforceAllowance: true });
      expect(first).toMatchObject({ failed: 1, processed: 0 });
      expect(await used()).toBe(0);

      const second = await sync({ enforceAllowance: true });
      expect(second).toMatchObject({ processed: 1, failed: 0 });
      expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(1);
      expect(await meta()).toMatchObject({ emailsUsed: 1, emailsTriaged: 1 }); // triage counted once across both attempts
    });

    it('the triage backstop stops triage even when no slot is used', async () => {
      await store.saveClient(USER, { triageLimit: 2 });
      deliverN(4);
      triageSays({ m1: { isActionable: false }, m2: { isActionable: false }, m3: { isActionable: false }, m4: { isActionable: false } });

      const result = await sync({ enforceAllowance: true });

      expect(result).toMatchObject({ processed: 2, deferred: 2, allowanceExhausted: true });
      expect(ai.triageEmail).toHaveBeenCalledTimes(2);
      expect(await meta()).toMatchObject({ emailsTriaged: 2, emailsUsed: 0 });
    });

    it('resumes with the waiting emails once the allowance is raised, without a lost retry', async () => {
      await store.saveClient(USER, { emailAllowance: 1 });
      deliverN(3);
      await sync({ enforceAllowance: true });
      await sync({ enforceAllowance: true }); // refused again: still waiting
      await store.saveClient(USER, { emailAllowance: 3 });

      const result = await sync({ enforceAllowance: true });

      expect(result).toMatchObject({ processed: 2, allowanceExhausted: false });
      expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);
      expect(await used()).toBe(3);
    });

    it('two concurrent passes cannot take more slots than the allowance', async () => {
      await store.saveClient(USER, { emailAllowance: 1 });
      deliverN(2);
      const client = await store.getClientFull(USER);
      const emails = await Promise.all(['m1', 'm2'].map(async (id) => (await fake.gmail.users.messages.get({ userId: 'me', id })).data));
      const run = (email) =>
        processEmail(email, { ...client }, { gmail: fake.gmail, store, gemini: ai, cabinet: {}, models: {}, enforceAllowance: true });

      const results = await Promise.all(emails.map(run));

      expect(results.map((r) => r?.status).sort()).toEqual(['allowance_exhausted', 'completed']);
      expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(1);
      expect(await used()).toBe(1);
    });

    it('does nothing about the allowance when it is not enforced (self-hosted)', async () => {
      await store.saveClient(USER, { emailAllowance: 1, triageLimit: 1 });
      deliverN(3);

      const result = await sync();

      expect(result).toMatchObject({ processed: 3, allowanceExhausted: false });
      expect(await meta()).toMatchObject({ emailsUsed: 0, emailsTriaged: 0 });
    });
  });
});

describe('sync scheduler and graceful shutdown', () => {
  let store;
  let fake;
  let ai;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    fake = createFakeGmail();
    ai = createFakeAI();
  });
  afterEach(() => vi.restoreAllMocks());

  const makeScheduler = (extra = {}) =>
    createSyncScheduler({
      listTenants: () => store.listActiveClients(),
      syncTenant: (userId, ctx) =>
        syncTenant(userId, {
          store,
          gmailFor: () => fake.gmail,
          processEmail,
          reconcileDrafts: async () => {},
          checkClient,
          messageDeps: () => ({ gemini: ai, cabinet: {} }),
          shouldStop: ctx.shouldStop,
          log: quiet,
        }),
      intervalMs: 60_000,
      log: quiet,
      ...extra,
    });

  it('on stop, finishes the in-flight message, starts no other, and keeps historyId', async () => {
    const start = String(fake.state.historyId);
    await store.updateWatchStatus(USER, start, undefined);
    for (const id of ['m1', 'm2', 'm3']) fake.deliver({ id });
    const gate = deferred();
    ai.triageEmail.mockImplementationOnce(async () => {
      await gate.promise;
      return { category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote' };
    });
    const scheduler = makeScheduler();

    const pass = scheduler.tick();
    await vi.waitFor(() => expect(ai.triageEmail).toHaveBeenCalledTimes(1));
    let stopped = false;
    const stopping = scheduler.stop().then(() => (stopped = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(stopped).toBe(false); // waits for the in-flight message

    gate.resolve();
    await stopping;
    const [result] = await pass;

    expect(result).toMatchObject({ processed: 1, deferred: 2, historyAdvanced: false });
    expect(ai.triageEmail).toHaveBeenCalledTimes(1);
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(1);
    expect((await store.getClientFull(USER)).processedMessageIds).toEqual(['m3']); // newest first
    expect(await scheduler.tick()).toEqual([]); // no new pass after stop
    expect(await scheduler.trigger(USER)).toEqual({ userId: USER, status: 'stopping' });
  });

  it('one tenant failing does not stop the pass for the others', async () => {
    await store.saveClient('second@example.com', approvedClient({ email: 'second@example.com' }));
    const calls = [];
    const scheduler = createSyncScheduler({
      listTenants: () => store.listActiveClients(),
      syncTenant: async (userId) => {
        calls.push(userId);
        if (userId === USER) throw new Error('db hiccup');
        return { userId, status: 'synced' };
      },
      intervalMs: 60_000,
      log: quiet,
    });

    const results = await scheduler.tick();

    expect(calls.sort()).toEqual(['owner@example.com', 'second@example.com']);
    expect(results.find((r) => r.userId === USER)).toMatchObject({ status: 'error', error: 'db hiccup' });
  });

  it('runs the periodic jobs on start and stops them on stop', async () => {
    const run = vi.fn(async () => {});
    const scheduler = makeScheduler({ periodicJobs: [{ name: 'job', intervalMs: 3_600_000, run }] });

    scheduler.start();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await scheduler.stop();
  });
});

describe('checkClient', () => {
  it('admits an approved tenant past 50 drafts or an old trialStartedAt (no trial limit)', () => {
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    expect(checkClient({ status: 'approved', workerActive: true, draftsCreated: 50 })).toEqual({ ok: true });
    expect(checkClient({ status: 'approved', draftsCreated: 750, trialStartedAt: old })).toEqual({ ok: true });
  });

  it('only gates on the worker toggle', () => {
    expect(checkClient({ status: 'approved', workerActive: false })).toEqual({ ok: false, reason: 'worker switched off' });
  });
});
