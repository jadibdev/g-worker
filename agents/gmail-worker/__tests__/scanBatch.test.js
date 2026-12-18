import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

process.env.NODE_ENV = 'test';

import { runScanBatch } from '../lib/scanBatch.js';
import { RECENT_SCAN_QUERY } from '../lib/tenantSync.js';
import { MemoryStore } from '@g-worker/adk/services';
import { createFakeGmail, createFakeAI, approvedClient } from './helpers/fakeGmail.js';

const USER = 'owner@example.com';
const quiet = { log() {}, warn() {}, error() {} };

describe('runScanBatch (the Scan & draft button)', () => {
  let store;
  let fake;
  let ai;
  let services;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    fake = createFakeGmail();
    ai = createFakeAI();
    services = {
      store,
      cabinet: {},
      ai,
      config: { google: {}, ai: { models: { fast: 'f', smart: 's' } }, allowance: { enforce: false } },
    };
  });
  afterEach(() => vi.restoreAllMocks());

  const scan = (options = {}) => runScanBatch(USER, services, { gmailFor: () => fake.gmail, log: quiet, ...options });
  const deliverN = (n) => Array.from({ length: n }, (_, i) => fake.deliver({ id: `m${i + 1}` }));
  const triaged = () => ai.triageEmail.mock.calls.map(([prompt]) => /Subject (m\d+)/.exec(prompt)?.[1]);

  it('takes recent inbox mail, read or unread, without Promotions and Social, newest first', async () => {
    fake.deliver({ id: 'old', labelIds: ['INBOX'] }); // already read, no category tabs at all
    fake.deliver({ id: 'promo', labelIds: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'] });
    fake.deliver({ id: 'social', labelIds: ['INBOX', 'UNREAD', 'CATEGORY_SOCIAL'] });
    fake.deliver({ id: 'm4', labelIds: ['INBOX', 'UNREAD', 'CATEGORY_PRIMARY'] });

    const result = await scan();

    expect(fake.gmail.users.messages.list).toHaveBeenCalledWith(expect.objectContaining({ q: RECENT_SCAN_QUERY }));
    expect(RECENT_SCAN_QUERY).toBe('{in:inbox in:sent} newer_than:14d -category:promotions -category:social');
    expect(result).toMatchObject({ status: 'synced', mode: 'recent', processed: 2, done: true });
    expect(fake.gmail.users.messages.get.mock.calls.map(([a]) => a.id)).toEqual(['m4', 'old']);
  });

  it('does not rely on the unread flag: a processed email is never fetched again, even if it is still unread', async () => {
    deliverN(3);
    await scan({ batchSize: 2 });
    // Gmail says m3 and m2 are unread again (the user marked them unread); the lease rows say they are done.
    for (const id of ['m3', 'm2']) fake.state.messages.get(id).labelIds.push('UNREAD');
    fake.gmail.users.messages.get.mockClear();

    const result = await scan({ batchSize: 2 });

    expect(fake.gmail.users.messages.get.mock.calls.map(([a]) => a.id)).toEqual(['m1']);
    expect(result).toMatchObject({ processed: 1, done: true });
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);
  });

  it('handles one small batch per call and finishes over several calls without drafting twice', async () => {
    deliverN(5);

    const first = await scan({ batchSize: 2 });
    expect(first).toMatchObject({ processed: 2, deferred: 3, done: false });
    const second = await scan({ batchSize: 2 });
    expect(second).toMatchObject({ processed: 2, deferred: 1, done: false });
    const third = await scan({ batchSize: 2 });
    expect(third).toMatchObject({ processed: 1, deferred: 0, done: true });

    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(5);
    expect(triaged()).toEqual(['m5', 'm4', 'm3', 'm2', 'm1']); // newest first, each once
  });

  it('hosted, setting off: emails stay unread and are still drafted once', async () => {
    services.config.allowance.enforce = true;
    deliverN(2);

    await scan();
    const second = await scan();

    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(2);
    expect(second).toMatchObject({ processed: 0, done: true });
    expect([...fake.state.messages.values()].every((m) => m.labelIds.includes('UNREAD'))).toBe(true);
  });

  it('never moves the background sync position', async () => {
    await store.updateWatchStatus(USER, '42', undefined);
    deliverN(2);

    await scan();

    expect((await store.getClientMeta(USER)).historyId).toBe('42');
  });

  it('stops at the allowance, with no more model calls, and reports done', async () => {
    services.config.allowance.enforce = true;
    await store.saveClient(USER, { emailAllowance: 3 });
    deliverN(6);

    const first = await scan({ batchSize: 2 });
    const second = await scan({ batchSize: 2 });
    expect(first.done).toBe(false);
    expect(second).toMatchObject({ processed: 1, allowanceExhausted: true, done: true });
    ai.triageEmail.mockClear();

    const third = await scan({ batchSize: 2 });

    expect(third).toMatchObject({ status: 'synced', processed: 0, allowanceExhausted: true, done: true });
    expect(ai.triageEmail).not.toHaveBeenCalled();
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);
    expect((await store.getClientMeta(USER)).emailsUsed).toBe(3);
  });

  it('a double click drafts each email once: the second call is told it is busy', async () => {
    deliverN(3);
    let release;
    const gate = new Promise((r) => (release = r));
    ai.triageEmail.mockImplementationOnce(async () => {
      await gate;
      return { category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'quote' };
    });

    const firstClick = scan();
    await vi.waitFor(() => expect(ai.triageEmail).toHaveBeenCalledTimes(1));
    const secondClick = await scan();
    release();
    const first = await firstClick;

    expect(secondClick).toMatchObject({ status: 'busy', done: true });
    expect(first).toMatchObject({ status: 'synced', processed: 3 });
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);
  });

  it('reports a failed email without marking the scan done, so the page can retry', async () => {
    deliverN(2);
    ai.triageEmail.mockRejectedValueOnce(new Error('model timeout'));

    const result = await scan();

    expect(result).toMatchObject({ processed: 1, failed: 1, done: false });
    const retry = await scan();
    expect(retry).toMatchObject({ processed: 1, failed: 0, done: true });
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(2);
  });

  it('an older message in a thread that was already handled gets no draft on a later call', async () => {
    services.config.allowance.enforce = true;
    fake.deliver({ id: 'a', threadId: 'T' });
    fake.deliver({ id: 'b', threadId: 'T' }); // the newest in the thread

    await scan({ batchSize: 1 }); // drafts b; a would have been left for the next call
    const second = await scan({ batchSize: 1 });

    expect(second).toMatchObject({ processed: 0, done: true });
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(1);
    expect(ai.triageEmail).toHaveBeenCalledTimes(1);
    expect((await store.getClientMeta(USER)).emailsUsed).toBe(1);
  });

  it('messages that cannot be leased are skipped, not counted as scanned, and do not hide older mail', async () => {
    deliverN(3); // m1..m3 are the older, processable ones
    for (let i = 1; i <= 12; i++) {
      fake.deliver({ id: `u${i}` });
      await store.acquireMessageLock(USER, `u${i}`); // leased elsewhere, so this call cannot take it
    }

    const result = await scan();

    expect(result).toMatchObject({ processed: 3, failed: 0, done: true });
    expect(result.skipped).toBe(12);
    expect(fake.gmail.users.drafts.create).toHaveBeenCalledTimes(3);
  });

  it('a thread whose newest message is the user\'s own reply is skipped whole: no triage, no slot, no draft', async () => {
    services.config.allowance.enforce = true;
    fake.deliver({ id: 'in1', threadId: 'T' });
    fake.deliver({ id: 'out1', threadId: 'T', from: 'Me <owner@example.com>', labelIds: ['SENT'] });

    const first = await scan({ batchSize: 1 });
    const second = await scan({ batchSize: 1 });

    for (const result of [first, second]) expect(result).toMatchObject({ processed: 0, failed: 0, done: true });
    expect(ai.triageEmail).not.toHaveBeenCalled();
    expect(fake.gmail.users.drafts.create).not.toHaveBeenCalled();
    expect((await store.getClientMeta(USER)).emailsUsed).toBe(0);
  });
});

describe('runScanBatch onboarding where no worker runs', () => {
  let store;
  let fake;
  let ai;
  let services;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store = new MemoryStore();
    await store.saveClient(USER, approvedClient({ scanStatus: 'pending' }));
    fake = createFakeGmail();
    fake.deliver({ id: 'm1' });
    ai = createFakeAI();
    ai.inferBusinessContext = vi.fn(async () => ({ businessDescription: 'A studio', role: 'Owner', confidenceScore: 'HIGH' }));
    services = {
      store,
      cabinet: {},
      ai,
      config: { google: {}, ai: { models: { fast: 'f', smart: 's' } }, allowance: { enforce: true }, onboardOnDemand: true },
    };
  });
  afterEach(() => vi.restoreAllMocks());

  const scan = () => runScanBatch(USER, services, { gmailFor: () => fake.gmail, log: quiet });

  it('learns the business context in its own call, then drafts on the next one', async () => {
    const first = await scan();

    expect(first).toMatchObject({ status: 'onboarded', processed: 0, done: false });
    expect(await store.getClientMeta(USER)).toMatchObject({ scanStatus: 'complete', businessContext: { businessDescription: 'A studio' } });
    expect(ai.triageEmail).not.toHaveBeenCalled();

    const second = await scan();

    expect(second).toMatchObject({ status: 'synced', processed: 1, done: true });
    expect(ai.inferBusinessContext).toHaveBeenCalledTimes(1);
  });

  it('does not repeat an inference the account already used, and still gets to the email', async () => {
    await store.claimOnboardingInference(USER);

    expect((await scan()).status).toBe('onboarded');
    expect(await scan()).toMatchObject({ status: 'synced', processed: 1 });
    expect(ai.inferBusinessContext).not.toHaveBeenCalled();
  });

  it('frees the account when the onboarding scan fails, and tries again on the next call', async () => {
    fake.gmail.users.getProfile.mockRejectedValueOnce(new Error('Gmail is down'));

    await expect(scan()).rejects.toThrow('Gmail is down');
    expect((await store.getClientMeta(USER)).scanStatus).toBe('failed');

    expect((await scan()).status).toBe('onboarded');
    expect(ai.inferBusinessContext).toHaveBeenCalledTimes(1);
  });

  it('answers busy while another call holds the account', async () => {
    await store.claimTenantSync(USER, 60);

    expect(await scan()).toMatchObject({ status: 'busy', done: true });
    expect(ai.inferBusinessContext).not.toHaveBeenCalled();
  });

  it('leaves onboarding to the worker where there is one', async () => {
    services.config.onboardOnDemand = false;

    expect(await scan()).toMatchObject({ status: 'synced', processed: 1 });
    expect(ai.inferBusinessContext).not.toHaveBeenCalled();
  });
});
