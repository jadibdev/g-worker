import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

process.env.NODE_ENV = 'test';

import { processEmail } from '../index.js';
import { findExistingDraftForThread, shouldReconcileDraft } from '../lib/draftReconcile.js';
import { MemoryStore } from '@plaintextops/adk/services';
import { createFakeGmail, createFakeAI, approvedClient } from './helpers/fakeGmail.js';

const USER = 'owner@example.com';

const silence = () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
};

describe('crash-safe drafts (old spec §7.2–7.3)', () => {
  beforeEach(silence);
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // The test old spec §7.3 step 4 mandates, with the store mocked as in processEmail.test.js.
  it('when drafts.create succeeds on attempt 1 but addPendingDraft throws a DB error, attempt 2 (retryCount: 1) discovers the existing Gmail draft via drafts.list and completes persistence without calling drafts.create a second time', async () => {
    const { gmail, deliver } = createFakeGmail();
    const ai = createFakeAI();
    const email = deliver({ id: 'm1', threadId: 't1' });
    const store = {
      acquireMessageLock: vi
        .fn()
        .mockResolvedValueOnce({ acquired: true, existingDraftId: null, retryCount: 0 })
        .mockResolvedValueOnce({ acquired: true, existingDraftId: null, retryCount: 1 }),
      finalizeMessageLock: vi.fn(),
      addPendingDraft: vi.fn().mockRejectedValueOnce(new Error('connection reset')).mockResolvedValue(undefined),
      addActivity: vi.fn(),
      incrementAnalytics: vi.fn(),
      getFilesFromRegistry: vi.fn().mockResolvedValue([]),
    };
    const deps = { store, gmail, gemini: ai, cabinet: {} };

    await expect(processEmail(email, { id: USER, ...approvedClient() }, deps)).rejects.toThrow('connection reset');
    expect(store.finalizeMessageLock).toHaveBeenLastCalledWith(USER, 'm1', 'failed', 'connection reset');

    await processEmail(email, { id: USER, ...approvedClient() }, deps);

    expect(gmail.users.drafts.create).toHaveBeenCalledTimes(1);
    expect(gmail.users.drafts.list).toHaveBeenCalledTimes(1);
    expect(store.addPendingDraft).toHaveBeenLastCalledWith(USER, expect.objectContaining({ draftId: 'r-1', threadId: 't1' }));
    expect(store.addActivity).toHaveBeenCalledWith(USER, expect.objectContaining({ draftId: 'r-1', emailId: 'm1' }));
    expect(store.finalizeMessageLock).toHaveBeenLastCalledWith(USER, 'm1', 'completed', undefined);
    // Attempt 1 crashed before counting, so the adopting attempt counts the draft.
    expect(store.incrementAnalytics.mock.calls.filter(([, field]) => field === 'draftsCreated')).toHaveLength(1);
  });

  /**
   * A real crash: the process dies after drafts.create, so nothing marks the
   * lease failed. The rerun waits for the 5-minute lease to expire, reclaims
   * it and must adopt the draft.
   */
  async function crashThenRerun({ crashAt }) {
    const store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    const { gmail, deliver } = createFakeGmail();
    const ai = createFakeAI();
    const email = deliver({ id: 'm1', threadId: 't1' });

    class Crash extends Error {}
    const overrides = {
      [crashAt]: async () => {
        throw new Crash(`process killed in ${crashAt}`);
      },
      // A killed process never gets to mark its lease failed.
      finalizeMessageLock: async () => {},
    };
    const crashingStore = new Proxy(store, {
      get(target, prop) {
        if (prop in overrides) return overrides[prop];
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));

    const client1 = { id: USER, ...(await store.getClientFull(USER)) };
    await expect(processEmail(email, client1, { store: crashingStore, gmail, gemini: ai, cabinet: {} })).rejects.toBeInstanceOf(Crash);
    expect(gmail.users.drafts.create).toHaveBeenCalledTimes(1);

    // Still leased: a rerun inside the lease does nothing.
    const client2 = { id: USER, ...(await store.getClientFull(USER)) };
    await processEmail(email, client2, { store, gmail, gemini: ai, cabinet: {} });
    expect(ai.triageEmail).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-01T10:06:00Z'));
    const client3 = { id: USER, ...(await store.getClientFull(USER)) };
    const result = await processEmail(email, client3, { store, gmail, gemini: ai, cabinet: {} });

    return { store, gmail, ai, result };
  }

  it('crash after drafts.create, before the draft id is recorded: the rerun finds the draft with drafts.list', async () => {
    const { store, gmail, result } = await crashThenRerun({ crashAt: 'recordMessageDraftCreated' });

    expect(result).toMatchObject({ status: 'completed', action: 'draft' });
    expect(gmail.users.drafts.create).toHaveBeenCalledTimes(1);
    expect(gmail.users.drafts.list).toHaveBeenCalled();
    const after = await store.getClientFull(USER);
    expect(after.pendingDrafts.map((d) => d.draftId)).toEqual(['r-1']);
    expect(after.processedMessageIds).toEqual(['m1']);
    expect(after.activities.filter((a) => a.emailId === 'm1')).toHaveLength(1);
    expect(after.draftsCreated).toBe(1);
  });

  it('crash after the draft id is recorded, before the terminal commit: the rerun confirms it with drafts.get', async () => {
    const { store, gmail, result } = await crashThenRerun({ crashAt: 'addActivity' });

    expect(result).toMatchObject({ status: 'completed', action: 'draft' });
    expect(gmail.users.drafts.create).toHaveBeenCalledTimes(1);
    expect(gmail.users.drafts.get).toHaveBeenCalledWith({ userId: 'me', id: 'r-1' });
    expect(gmail.users.drafts.list).not.toHaveBeenCalled();
    const after = await store.getClientFull(USER);
    expect(after.pendingDrafts.map((d) => d.draftId)).toEqual(['r-1']);
    expect(after.activities.filter((a) => a.emailId === 'm1')).toHaveLength(1);
    expect(after.draftsCreated).toBe(1);
  });

  it('a first attempt never adopts a draft that answers another message in the same thread', async () => {
    const store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    const { gmail, deliver } = createFakeGmail();
    const ai = createFakeAI();

    await processEmail(deliver({ id: 'm1', threadId: 't1' }), { id: USER, ...(await store.getClientFull(USER)) }, { store, gmail, gemini: ai, cabinet: {} });
    await processEmail(deliver({ id: 'm2', threadId: 't1' }), { id: USER, ...(await store.getClientFull(USER)) }, { store, gmail, gemini: ai, cabinet: {} });

    expect(gmail.users.drafts.create).toHaveBeenCalledTimes(2);
    expect(gmail.users.drafts.list).not.toHaveBeenCalled();
  });
});

describe('findExistingDraftForThread', () => {
  beforeEach(silence);
  afterEach(() => vi.restoreAllMocks());

  it('prefers the known draft id', async () => {
    const { gmail } = createFakeGmail();
    await gmail.users.drafts.create({ requestBody: { message: { threadId: 't1' } } });
    expect((await findExistingDraftForThread(gmail, 't1', 'r-1')).id).toBe('r-1');
    expect(gmail.users.drafts.list).not.toHaveBeenCalled();
  });

  it('falls back to drafts.list when the known draft is gone', async () => {
    const { gmail } = createFakeGmail();
    await gmail.users.drafts.create({ requestBody: { message: { threadId: 't1' } } });
    expect((await findExistingDraftForThread(gmail, 't1', 'r-deleted')).id).toBe('r-1');
  });

  it('skips excluded drafts and reports none', async () => {
    const { gmail } = createFakeGmail();
    await gmail.users.drafts.create({ requestBody: { message: { threadId: 't1' } } });
    expect(await findExistingDraftForThread(gmail, 't1', null, [{ draftId: 'r-1', threadId: 't1' }], { excludeDraftIds: ['r-1'] })).toBeNull();
  });

  it('follows drafts.list pages', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: { drafts: [{ id: 'a', message: { threadId: 'other' } }], nextPageToken: 'p2' } })
      .mockResolvedValueOnce({ data: { drafts: [{ id: 'b', message: { threadId: 't1' } }] } });
    const gmail = { users: { drafts: { list, get: vi.fn().mockResolvedValue({ data: { id: 'b' } }) } } };
    expect((await findExistingDraftForThread(gmail, 't1')).id).toBe('b');
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ pageToken: 'p2' }));
  });

  it('treats a drafts.list failure as "none found"', async () => {
    const gmail = { users: { drafts: { list: vi.fn().mockRejectedValue(new Error('503')), get: vi.fn() } } };
    expect(await findExistingDraftForThread(gmail, 't1')).toBeNull();
  });

  it('shouldReconcileDraft: only on a retry or with a recorded draft id', () => {
    expect(shouldReconcileDraft({ acquired: true, existingDraftId: null, retryCount: 0 })).toBe(false);
    expect(shouldReconcileDraft({ acquired: true, existingDraftId: null, retryCount: 1 })).toBe(true);
    expect(shouldReconcileDraft({ acquired: true, existingDraftId: 'r-1', retryCount: 0 })).toBe(true);
  });
});
