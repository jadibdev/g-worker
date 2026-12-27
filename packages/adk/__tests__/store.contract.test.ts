/**
 * Shared contract suite for `Store` implementations (spec §5.2).
 *
 * Always runs against `MemoryStore`. Runs against `PgStore` too when
 * TEST_DATABASE_URL points at a Postgres database. That database is wiped:
 * the suite drops and recreates the `public` and `drizzle` schemas, then
 * applies the generated migrations.
 *
 *   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/gworker_test npm test -w @g-worker/adk
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, type DbHandle } from '../src/db/client.ts';
import { runMigrations } from '../src/db/migrate.ts';
import { MemoryStore } from '../src/store/memoryStore.ts';
import { PgStore } from '../src/store/pgStore.ts';
import type { TransitionalStore } from '../src/types/store.ts';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const tokenKey = randomBytes(32).toString('hex');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Harness {
  setup(): Promise<void>;
  reset(): Promise<TransitionalStore>;
  teardown(): Promise<void>;
  /** Raw SQL access, for checks that only make sense against Postgres. */
  handle?: () => DbHandle;
}

const memoryHarness = (): Harness => ({
  async setup() {},
  async reset() {
    return new MemoryStore();
  },
  async teardown() {},
});

const pgHarness = (): Harness => {
  let handle: DbHandle | undefined;
  return {
    async setup() {
      handle = createDb(TEST_DATABASE_URL!, { max: 10 });
      await handle.sql`DROP SCHEMA IF EXISTS drizzle CASCADE`;
      await handle.sql`DROP SCHEMA IF EXISTS public CASCADE`;
      await handle.sql`CREATE SCHEMA public`;
      await runMigrations(handle.db);
    },
    async reset() {
      await handle!.sql`TRUNCATE clients, deleted_usage CASCADE`;
      return new PgStore(handle!, { tokenKey });
    },
    async teardown() {
      await handle?.close();
    },
    handle: () => handle!,
  };
};

const implementations: Array<[string, () => Harness]> = [['MemoryStore', memoryHarness]];
if (TEST_DATABASE_URL) implementations.push(['PgStore', pgHarness]);
else console.info('[store.contract] TEST_DATABASE_URL not set: PgStore contract tests skipped');

describe.skipIf(TEST_DATABASE_URL)('PgStore (no TEST_DATABASE_URL)', () => {
  it.skip('set TEST_DATABASE_URL to run the PgStore contract suite', () => {});
});

describe.each(implementations)('%s contract', (_name, makeHarness) => {
  const harness = makeHarness();
  let store: TransitionalStore;

  beforeAll(() => harness.setup(), 60_000);
  afterAll(() => harness.teardown());
  beforeEach(async () => {
    store = await harness.reset();
  });

  const approved = (id: string, extra: Record<string, unknown> = {}) =>
    store.saveClient(id, { email: id, status: 'approved', workerActive: true, refreshToken: `rt-${id}`, ...extra });

  describe('clients', () => {
    it('returns null for an unknown client', async () => {
      expect(await store.getClientMeta('nobody@x.com')).toBeNull();
      expect(await store.getClientWithActivities('nobody@x.com')).toBeNull();
      expect(await store.getClientFull('nobody@x.com')).toBeNull();
    });

    it('creates on first save, applies defaults and omits unset fields', async () => {
      await store.saveClient('a@x.com', { email: 'a@x.com', tone: 'Casual' });
      const client = await store.getClientMeta('a@x.com');
      expect(client).toMatchObject({
        id: 'a@x.com',
        email: 'a@x.com',
        tone: 'Casual',
        workerActive: true,
        hasRefreshToken: false,
        draftsCreated: 0,
        draftsSent: 0,
        emailsAnalyzed: 0,
      });
      expect(client).not.toHaveProperty('historyId');
      expect(client).not.toHaveProperty('refreshToken');
      expect(client).not.toHaveProperty('status');
      expect(typeof client!.updatedAt).toBe('string');
    });

    it('merges later saves and keeps unknown fields', async () => {
      await store.saveClient('a@x.com', {
        email: 'a@x.com',
        categories: { lead: true, spam: false },
        businessContext: { businessName: 'Oasis', industry: 'HVAC' },
        learnedRules: ['Always sign as Sam'],
        cabinet: ['file_1'],
        importedAt: '2026-01-01T00:00:00.000Z',
        externalRef: 'ref_1',
      });
      await store.saveClient('a@x.com', { tone: 'Formal', scanStatus: 'complete', onboardingSeen: true });

      const client = await store.getClientMeta('a@x.com');
      expect(client).toMatchObject({
        email: 'a@x.com',
        tone: 'Formal',
        scanStatus: 'complete',
        categories: { lead: true, spam: false },
        businessContext: { businessName: 'Oasis', industry: 'HVAC' },
        learnedRules: ['Always sign as Sam'],
        cabinet: ['file_1'],
        importedAt: '2026-01-01T00:00:00.000Z',
        externalRef: 'ref_1',
        onboardingSeen: true,
      });
    });

    it('never writes derived keys and clears a field saved as null', async () => {
      await store.saveClient('a@x.com', { historyId: '42', hasRefreshToken: true, isWorkerLive: true } as never);
      expect(await store.getClientMeta('a@x.com')).toMatchObject({ historyId: '42', hasRefreshToken: false });
      expect(await store.getClientMeta('a@x.com')).not.toHaveProperty('isWorkerLive');

      await store.saveClient('a@x.com', { historyId: null });
      expect(await store.getClientMeta('a@x.com')).not.toHaveProperty('historyId');
    });

    it('returns timestamps as ISO strings and accepts epoch milliseconds', async () => {
      await store.saveClient('a@x.com', { scanCompletedAt: '2026-11-27T10:00:00Z', scannedThrough: '2026-11-27T10:05:00Z', watchExpiration: '1795780800000' });
      const client = await store.getClientMeta('a@x.com');
      expect(client!.scanCompletedAt).toBe('2026-11-27T10:00:00.000Z');
      expect(client!.scannedThrough).toBe('2026-11-27T10:05:00.000Z');
      expect(client!.watchExpiration).toBe(new Date(1795780800000).toISOString());
    });

    it('updateWatchStatus stores the history id as text and keeps the expiry when none is given', async () => {
      await store.saveClient('a@x.com', { email: 'a@x.com' });
      await store.updateWatchStatus('a@x.com', 12345, 1795780800000);
      expect(await store.getClientMeta('a@x.com')).toMatchObject({
        historyId: '12345',
        watchExpiration: new Date(1795780800000).toISOString(),
      });

      await store.updateWatchStatus('a@x.com', '12346', undefined);
      expect(await store.getClientMeta('a@x.com')).toMatchObject({
        historyId: '12346',
        watchExpiration: new Date(1795780800000).toISOString(),
      });
    });

    it('updateHeartbeat records the time', async () => {
      await store.saveClient('a@x.com', { email: 'a@x.com' });
      const before = Date.now();
      await store.updateHeartbeat('a@x.com');
      const { lastHeartbeat } = (await store.getClientMeta('a@x.com'))!;
      expect(new Date(lastHeartbeat as string).getTime()).toBeGreaterThanOrEqual(before - 5_000);
    });

    it('listActiveClients returns only active, approved or hired clients with a token', async () => {
      await approved('on@x.com');
      await approved('hired@x.com', { status: 'hired' });
      await approved('paused@x.com', { workerActive: false });
      await approved('pending@x.com', { status: 'pending_approval' });
      await store.saveClient('notoken@x.com', { status: 'approved' });

      const active = await store.listActiveClients();
      expect(active.map((c) => c.id).sort()).toEqual(['hired@x.com', 'on@x.com']);
      expect(active.find((c) => c.id === 'on@x.com')!.refreshToken).toBe('rt-on@x.com');
      expect((await store.getActiveClients()).length).toBe(2);
    });

    it('deleteClient removes the client and everything under it', async () => {
      await approved('a@x.com');
      await store.addActivity('a@x.com', { id: 'act1', description: 'x' });
      await store.addPendingDraft('a@x.com', { draftId: 'd1', subject: 's' } as never);
      await store.addFileToRegistry('a@x.com', { id: 'f1', name: 'a.pdf', storageName: 'a.pdf' } as never);
      await store.acquireMessageLock('a@x.com', 'm1');
      await store.deleteClient('a@x.com');
      expect(await store.getClientFull('a@x.com')).toBeNull();
      expect(await store.getFilesFromRegistry('a@x.com', ['f1'])).toEqual([]);

      await store.saveClient('a@x.com', { email: 'a@x.com' });
      const fresh = await store.getClientFull('a@x.com');
      expect(fresh!.activities).toEqual([]);
      expect((await store.acquireMessageLock('a@x.com', 'm1')).acquired).toBe(true);
    });
  });

  describe('refresh tokens', () => {
    it('returns the token to server callers and flags hasRefreshToken', async () => {
      await store.saveClient('a@x.com', { email: 'a@x.com', refreshToken: '1//secret-token' });

      expect(await store.getClientMeta('a@x.com')).toMatchObject({ refreshToken: '1//secret-token', hasRefreshToken: true });
      expect(await store.getClientWithActivities('a@x.com')).toMatchObject({ refreshToken: '1//secret-token' });
      expect(await store.getClientFull('a@x.com')).toMatchObject({ refreshToken: '1//secret-token' });
      expect(await store.getClient('a@x.com')).toMatchObject({ refreshToken: '1//secret-token' });
    });

    it('keeps the token when a save omits it, replaces it, and deletes it on null', async () => {
      await store.saveClient('a@x.com', { refreshToken: 'first' });
      await store.saveClient('a@x.com', { tone: 'x' });
      expect((await store.getClientMeta('a@x.com'))!.refreshToken).toBe('first');

      await store.saveClient('a@x.com', { refreshToken: 'second' });
      expect((await store.getClientMeta('a@x.com'))!.refreshToken).toBe('second');

      await store.saveClient('a@x.com', { refreshToken: null });
      const client = await store.getClientMeta('a@x.com');
      expect(client).not.toHaveProperty('refreshToken');
      expect(client!.hasRefreshToken).toBe(false);
    });

    it.runIf(harness.handle)('is stored encrypted in client_credentials, never on clients', async () => {
      const { sql } = harness.handle!();
      await store.saveClient('a@x.com', { refreshToken: '1//secret-token' });

      const [cred] = await sql`SELECT encrypted_refresh_token FROM client_credentials WHERE user_id = 'a@x.com'`;
      expect(cred!.encrypted_refresh_token).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
      expect(cred!.encrypted_refresh_token).not.toContain('secret');

      const [row] = await sql`SELECT row_to_json(c)::text AS json FROM clients c WHERE id = 'a@x.com'`;
      expect(row!.json).not.toContain('secret');
    });

    it.runIf(harness.handle)('fails loudly when the stored token was encrypted with another key', async () => {
      await store.saveClient('a@x.com', { refreshToken: 'tok' });
      const otherKeyStore = new PgStore(harness.handle!(), { tokenKey: randomBytes(32).toString('hex') });
      await expect(otherKeyStore.getClientMeta('a@x.com')).rejects.toThrow(/TOKEN_ENCRYPTION_KEY/);
    });
  });

  describe('analytics', () => {
    it('increments atomically under concurrency', async () => {
      await store.saveClient('a@x.com', { email: 'a@x.com' });
      await Promise.all(Array.from({ length: 25 }, () => store.incrementAnalytics('a@x.com', 'draftsCreated')));
      await store.incrementAnalytics('a@x.com', 'emailsAnalyzed');
      expect(await store.getClientMeta('a@x.com')).toMatchObject({ draftsCreated: 25, emailsAnalyzed: 1, draftsSent: 0 });
    });

    it('rejects unknown fields', async () => {
      await store.saveClient('a@x.com', { email: 'a@x.com' });
      await expect(store.incrementAnalytics('a@x.com', 'bogus' as never)).rejects.toThrow(/Invalid analytics field/);
    });
  });

  describe('activities', () => {
    beforeEach(() => store.saveClient('a@x.com', { email: 'a@x.com' }));

    it('round-trips fields, including JSON and unknown ones', async () => {
      await store.addActivity('a@x.com', {
        id: 'amber_t1',
        timestamp: '2026-11-27T10:00:00.000Z',
        category: 'LEAD',
        type: 'context_needed',
        threadId: 't1',
        emailId: 'm1',
        requirements: ['price list'],
        attachments: [{ filename: 'a.pdf', extractedText: null, extractionFailed: false }],
        trace: { version: 1, steps: [] },
        planName: 'legacy-extra',
      });
      const [activity] = (await store.getClientWithActivities('a@x.com'))!.activities;
      expect(activity).toEqual({
        id: 'amber_t1',
        timestamp: '2026-11-27T10:00:00.000Z',
        category: 'LEAD',
        type: 'context_needed',
        threadId: 't1',
        emailId: 'm1',
        requirements: ['price list'],
        attachments: [{ filename: 'a.pdf', extractedText: null, extractionFailed: false }],
        trace: { version: 1, steps: [] },
        planName: 'legacy-extra',
      });
    });

    it('lists the newest 50, newest first', async () => {
      for (let i = 0; i < 55; i++) {
        await store.addActivity('a@x.com', { id: `a${i}`, timestamp: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() });
      }
      const { activities } = (await store.getClientWithActivities('a@x.com'))!;
      expect(activities).toHaveLength(50);
      expect(activities[0]!.id).toBe('a54');
      expect(activities[49]!.id).toBe('a5');
    });

    it('stamps a timestamp when none is given', async () => {
      await store.addActivity('a@x.com', { id: 'x' });
      const [activity] = (await store.getClientWithActivities('a@x.com'))!.activities;
      expect(Date.now() - new Date(activity!.timestamp!).getTime()).toBeLessThan(60_000);
    });

    it('addActivity replaces; saveClient merges; deleteActivity removes', async () => {
      await store.addActivity('a@x.com', { id: 'x', description: 'one', subject: 'S' });
      await store.addActivity('a@x.com', { id: 'x', description: 'two' });
      let [activity] = (await store.getClientWithActivities('a@x.com'))!.activities;
      expect(activity).toMatchObject({ id: 'x', description: 'two' });
      expect(activity).not.toHaveProperty('subject');

      await store.saveClient('a@x.com', { activities: [{ id: 'x', status: 'sent' }] });
      [activity] = (await store.getClientWithActivities('a@x.com'))!.activities;
      expect(activity).toMatchObject({ id: 'x', description: 'two', status: 'sent' });

      await store.deleteActivity('a@x.com', 'x');
      expect((await store.getClientWithActivities('a@x.com'))!.activities).toEqual([]);
    });

    it('accepts numeric ids and returns them as strings', async () => {
      await store.logActivity('a@x.com', { id: 1700000000000, description: 'n' });
      const [activity] = (await store.getClientWithActivities('a@x.com'))!.activities;
      expect(activity!.id).toBe('1700000000000');
      await store.deleteActivity('a@x.com', 1700000000000);
      expect((await store.getClientWithActivities('a@x.com'))!.activities).toEqual([]);
    });
  });

  describe('pending drafts and contacts', () => {
    beforeEach(() => store.saveClient('a@x.com', { email: 'a@x.com' }));

    it('adds, lists and deletes pending drafts', async () => {
      await store.addPendingDraft('a@x.com', { draftId: 'r1', messageId: 'm1', threadId: 't1', subject: 'Hi', rfcMessageId: '<x@y>' });
      await store.addPendingDraft('a@x.com', { draftId: 'r2', threadId: 't2' });
      let { pendingDrafts } = (await store.getClientFull('a@x.com'))!;
      expect(pendingDrafts.find((d) => d.draftId === 'r1')).toMatchObject({
        id: 'r1',
        draftId: 'r1',
        messageId: 'm1',
        threadId: 't1',
        subject: 'Hi',
        rfcMessageId: '<x@y>',
      });
      expect(pendingDrafts).toHaveLength(2);

      await store.deletePendingDraft('a@x.com', 'r1');
      ({ pendingDrafts } = (await store.getClientFull('a@x.com'))!);
      expect(pendingDrafts.map((d) => d.draftId)).toEqual(['r2']);
    });

    it('merges contacts by email', async () => {
      await store.saveClient('a@x.com', { contacts: { 'b@y.com': { messageCount: 1, name: 'B' } } });
      await store.saveClient('a@x.com', { contacts: { 'b@y.com': { messageCount: 2 }, 'c@y.com': { name: 'C' } } });
      expect((await store.getClientFull('a@x.com'))!.contacts).toEqual({
        'b@y.com': { messageCount: 2, name: 'B' },
        'c@y.com': { name: 'C' },
      });
    });
  });

  describe('cabinet registry', () => {
    beforeEach(() => store.saveClient('a@x.com', { email: 'a@x.com' }));

    const file = (id: string, name = `${id}.pdf`) => ({
      id,
      name,
      storageName: `123_${name}`,
      type: 'application/pdf',
      size: 2048,
      uploadedAt: '2026-11-27T10:00:00.000Z',
      description: '',
      contentExcerpt: 'excerpt',
    });

    it('adds and reads files', async () => {
      await store.addFileToRegistry('a@x.com', file('f1'));
      expect(await store.getFileFromRegistry('a@x.com', 'f1')).toEqual(file('f1'));
      expect(await store.getFileFromRegistry('a@x.com', 'nope')).toBeNull();
    });

    it('returns files in the order asked, skipping unknown ids', async () => {
      await store.addFileToRegistry('a@x.com', file('f1'));
      await store.addFileToRegistry('a@x.com', file('f2'));
      const files = await store.getFilesFromRegistry('a@x.com', ['f2', 'missing', 'f1']);
      expect(files.map((f) => f.id)).toEqual(['f2', 'f1']);
      expect(await store.getFilesFromRegistry('a@x.com', [])).toEqual([]);
    });

    it('merges on re-add and hard-deletes', async () => {
      await store.addFileToRegistry('a@x.com', file('f1'));
      await store.addFileToRegistry('a@x.com', { ...file('f1'), description: 'Price list' });
      expect((await store.getFileFromRegistry('a@x.com', 'f1'))!.description).toBe('Price list');

      await store.hardDeleteFileFromRegistry('a@x.com', 'f1');
      expect(await store.getFileFromRegistry('a@x.com', 'f1')).toBeNull();
    });

    it('ignores a file without an id', async () => {
      await store.addFileToRegistry('a@x.com', { name: 'x' } as never);
      expect(await store.getFilesFromRegistry('a@x.com', ['undefined'])).toEqual([]);
    });
  });

  describe('message lock (lease contract, old spec §5.4)', () => {
    const user = 'a@x.com';
    beforeEach(() => store.saveClient(user, { email: user }));

    it('grants a fresh lock and refuses a second caller while the lease is live', async () => {
      expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: true, existingDraftId: null, retryCount: 0 });
      expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: false, existingDraftId: null, retryCount: 0 });
    });

    it('locks are per user and per message', async () => {
      await store.saveClient('b@x.com', { email: 'b@x.com' });
      expect((await store.acquireMessageLock(user, 'm1')).acquired).toBe(true);
      expect((await store.acquireMessageLock(user, 'm2')).acquired).toBe(true);
      expect((await store.acquireMessageLock('b@x.com', 'm1')).acquired).toBe(true);
    });

    it('a completed message is never reacquired and is listed as processed', async () => {
      await store.acquireMessageLock(user, 'm1');
      await store.recordMessageDraftCreated(user, 'm1', 'r-1');
      await store.finalizeMessageLock(user, 'm1', 'completed');

      expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: false, existingDraftId: 'r-1', retryCount: 0 });
      expect((await store.getClientFull(user))!.processedMessageIds).toEqual(['m1']);
    });

    it('finalize defaults to completed', async () => {
      await store.acquireMessageLock(user, 'm1');
      await store.finalizeMessageLock(user, 'm1');
      expect((await store.acquireMessageLock(user, 'm1')).acquired).toBe(false);
    });

    it('reclaims a failed row with the recorded draft id, and does not list it as processed', async () => {
      await store.acquireMessageLock(user, 'm1');
      await store.recordMessageDraftCreated(user, 'm1', 'r-1');
      await store.finalizeMessageLock(user, 'm1', 'failed', 'addPendingDraft: connection reset');
      expect((await store.getClientFull(user))!.processedMessageIds).toEqual([]);

      expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: true, existingDraftId: 'r-1', retryCount: 1 });
      // The reclaimed lease is live again.
      expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: false, existingDraftId: 'r-1', retryCount: 1 });
    });

    it('reclaims an expired processing lease (crashed worker)', async () => {
      expect((await store.acquireMessageLock(user, 'm1', 20)).acquired).toBe(true);
      expect((await store.acquireMessageLock(user, 'm1')).acquired).toBe(false);
      await sleep(60);
      expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: true, existingDraftId: null, retryCount: 1 });
    });

    it('stops reclaiming after 3 retries', async () => {
      await store.acquireMessageLock(user, 'm1');
      await store.finalizeMessageLock(user, 'm1', 'failed', 'boom');
      for (const expected of [1, 2, 3]) {
        expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: true, existingDraftId: null, retryCount: expected });
        await store.finalizeMessageLock(user, 'm1', 'failed', 'boom');
      }
      expect(await store.acquireMessageLock(user, 'm1')).toEqual({ acquired: false, existingDraftId: null, retryCount: 3 });
    });

    it('also stops reclaiming expired leases after 3 retries', async () => {
      await store.acquireMessageLock(user, 'm1', 1);
      for (const expected of [1, 2, 3]) {
        await sleep(15);
        expect((await store.acquireMessageLock(user, 'm1', 1)).retryCount).toBe(expected);
      }
      await sleep(15);
      expect(await store.acquireMessageLock(user, 'm1', 1)).toEqual({ acquired: false, existingDraftId: null, retryCount: 3 });
    });

    it('grants exactly one of many concurrent fresh acquires', async () => {
      const results = await Promise.all(Array.from({ length: 12 }, () => store.acquireMessageLock(user, 'race')));
      expect(results.filter((r) => r.acquired)).toEqual([{ acquired: true, existingDraftId: null, retryCount: 0 }]);
      expect(results.filter((r) => !r.acquired)).toHaveLength(11);
    });

    it('grants exactly one of many concurrent reclaims of an expired lease', async () => {
      await store.acquireMessageLock(user, 'race', 10);
      await store.recordMessageDraftCreated(user, 'race', 'r-9');
      await sleep(40);
      const results = await Promise.all(Array.from({ length: 12 }, () => store.acquireMessageLock(user, 'race')));
      expect(results.filter((r) => r.acquired)).toEqual([{ acquired: true, existingDraftId: 'r-9', retryCount: 1 }]);
      for (const loser of results.filter((r) => !r.acquired)) {
        expect(loser).toEqual({ acquired: false, existingDraftId: 'r-9', retryCount: 1 });
      }
    });

    it('grants exactly one of many concurrent reclaims of a failed row', async () => {
      await store.acquireMessageLock(user, 'race');
      await store.finalizeMessageLock(user, 'race', 'failed', 'x');
      const results = await Promise.all(Array.from({ length: 12 }, () => store.acquireMessageLock(user, 'race')));
      expect(results.filter((r) => r.acquired)).toHaveLength(1);
      expect(results.every((r) => r.retryCount === 1)).toBe(true);
    });

    it('rejects an invalid outcome', async () => {
      await store.acquireMessageLock(user, 'm1');
      await expect(store.finalizeMessageLock(user, 'm1', 'done' as never)).rejects.toThrow(/invalid outcome/);
    });

    it('throws rather than reporting "not acquired" when the client does not exist', async () => {
      await expect(store.acquireMessageLock('ghost@x.com', 'm1')).rejects.toThrow();
    });

    it('saveClient processedMessageIds marks messages completed (legacy path)', async () => {
      await store.saveClient(user, { processedMessageIds: ['old1'] });
      expect((await store.acquireMessageLock(user, 'old1')).acquired).toBe(false);
      expect((await store.getClientFull(user))!.processedMessageIds).toEqual(['old1']);
    });
  });

  describe('email allowance (hosted)', () => {
    const user = 'a@x.com';
    const enforce = { enforceAllowance: true };
    beforeEach(() => store.saveClient(user, { email: user, emailAllowance: 2, triageLimit: 3 }));
    const meta = async () => (await store.getClientMeta(user))!;
    /** Leases a message and runs it to the point it holds a slot. */
    const work = async (id: string) => {
      expect((await store.acquireMessageLock(user, id, enforce)).acquired).toBe(true);
      expect(await store.chargeTriage(user, id)).toBe(true);
      return store.reserveWorkSlot(user, id);
    };

    it('defaults to 15 slots and a triage backstop of 100 a day, with nothing counted', async () => {
      await store.saveClient('b@x.com', { email: 'b@x.com' });
      expect(await store.getClientMeta('b@x.com')).toMatchObject({ emailAllowance: 15, triageLimit: 100, emailsUsed: 0, emailsTriaged: 0 });
    });

    it('counts a message once in each counter, however often it is asked', async () => {
      await store.acquireMessageLock(user, 'm1', enforce);
      expect(await store.chargeTriage(user, 'm1')).toBe(true);
      expect(await store.chargeTriage(user, 'm1')).toBe(true);
      expect(await store.reserveWorkSlot(user, 'm1')).toBe(true);
      expect(await store.reserveWorkSlot(user, 'm1')).toBe(true);
      expect(await meta()).toMatchObject({ emailsTriaged: 1, emailsUsed: 1 });
    });

    it('refuses the slot past the allowance and counts nothing for the refused message', async () => {
      expect(await work('m1')).toBe(true);
      expect(await work('m2')).toBe(true);
      await store.acquireMessageLock(user, 'm3');
      expect(await store.reserveWorkSlot(user, 'm3')).toBe(false);
      expect((await meta()).emailsUsed).toBe(2);
      await store.saveClient(user, { emailAllowance: 3 });
      expect(await store.reserveWorkSlot(user, 'm3')).toBe(true); // the refusal left no flag behind
      expect((await meta()).emailsUsed).toBe(3);
    });

    it('refuses triage past the backstop', async () => {
      for (const id of ['m1', 'm2', 'm3']) {
        await store.acquireMessageLock(user, id);
        expect(await store.chargeTriage(user, id)).toBe(true);
      }
      await store.acquireMessageLock(user, 'm4');
      expect(await store.chargeTriage(user, 'm4')).toBe(false);
      expect((await meta()).emailsTriaged).toBe(3);
    });

    it('the backstop starts again the next day; the work slots do not', async () => {
      await store.saveClient(user, { emailAllowance: 5 });
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-12-26T23:59:00Z'));
        for (const id of ['m1', 'm2', 'm3']) await work(id);
        expect(await store.acquireMessageLock(user, 'm4', enforce)).toMatchObject({ acquired: false, allowanceExhausted: true });

        vi.setSystemTime(new Date('2026-12-27T00:01:00Z'));
        expect(await store.acquireMessageLock(user, 'm4', enforce)).toMatchObject({ acquired: true });
        expect(await store.chargeTriage(user, 'm4')).toBe(true);
        expect(await meta()).toMatchObject({ emailsTriaged: 1, triageDay: '2026-12-27', emailsUsed: 3 });
      } finally {
        vi.useRealTimers();
      }
    });

    it('releasing a slot gives it back, once', async () => {
      await work('m1');
      await store.releaseWorkSlot(user, 'm1');
      await store.releaseWorkSlot(user, 'm1');
      expect((await meta()).emailsUsed).toBe(0);
      expect(await store.reserveWorkSlot(user, 'm1')).toBe(true);
      expect((await meta()).emailsUsed).toBe(1);
    });

    it('never goes over the allowance or the backstop under concurrency', async () => {
      await store.saveClient(user, { triageLimit: 5 });
      const ids = Array.from({ length: 8 }, (_, i) => `r${i}`);
      for (const id of ids) await store.acquireMessageLock(user, id);
      const triage = await Promise.all(ids.map((id) => store.chargeTriage(user, id)));
      expect(triage.filter(Boolean)).toHaveLength(5);
      const slots = await Promise.all(ids.map((id) => store.reserveWorkSlot(user, id)));
      expect(slots.filter(Boolean)).toHaveLength(2);
      expect(await meta()).toMatchObject({ emailsTriaged: 5, emailsUsed: 2 });
    });

    it('refuses the lease up front once no slot is left, so no model call starts', async () => {
      await work('m1');
      await work('m2');
      expect(await store.acquireMessageLock(user, 'm3', enforce)).toEqual({
        acquired: false,
        existingDraftId: null,
        retryCount: 0,
        allowanceExhausted: true,
      });
      // Nothing was leased: without enforcement the message is still brand new.
      expect(await store.acquireMessageLock(user, 'm3')).toEqual({ acquired: true, existingDraftId: null, retryCount: 0 });
    });

    it('refuses the lease up front once the backstop is used, except for a message already counted in it', async () => {
      for (const id of ['m1', 'm2', 'm3']) {
        await store.acquireMessageLock(user, id);
        await store.chargeTriage(user, id);
      }
      await store.finalizeMessageLock(user, 'm1', 'failed', 'x');
      expect(await store.acquireMessageLock(user, 'm1', enforce)).toMatchObject({ acquired: true, retryCount: 1 });
      expect(await store.acquireMessageLock(user, 'm9', enforce)).toMatchObject({ acquired: false, allowanceExhausted: true });
    });

    it('a message that holds a slot can resume at the limit (a crashed attempt)', async () => {
      await work('m1');
      await work('m2');
      await store.finalizeMessageLock(user, 'm1', 'failed', 'crash'); // the slot is still held
      expect(await store.acquireMessageLock(user, 'm1', enforce)).toMatchObject({ acquired: true, retryCount: 1 });
      expect((await meta()).emailsUsed).toBe(2);
    });

    it('`released` gives back the retry the attempt used, so waiting never runs a message out of retries', async () => {
      for (let i = 0; i < 6; i++) {
        expect(await store.acquireMessageLock(user, 'm1')).toMatchObject({ acquired: true });
        await store.finalizeMessageLock(user, 'm1', 'released');
      }
      expect(await store.acquireMessageLock(user, 'm1')).toMatchObject({ acquired: true, retryCount: 1 });
    });

    it('saveClient cannot overwrite the counters', async () => {
      await work('m1');
      await store.saveClient(user, { emailsUsed: 0, emailsTriaged: 0, redraftsUsed: 0, inferenceClaimed: false } as never);
      expect(await meta()).toMatchObject({ emailsUsed: 1, emailsTriaged: 1 });
    });

    /** Leases and fails a message `n` times, so its retries are used up. */
    const failTimes = async (id: string, n: number) => {
      for (let i = 0; i < n; i++) {
        expect((await store.acquireMessageLock(user, id)).acquired).toBe(true);
        await store.finalizeMessageLock(user, id, 'failed', 'boom');
      }
    };

    it('gives the slot back when a message is dead-lettered after its last retry', async () => {
      await work('m1'); // attempt 0 holds the slot
      await store.finalizeMessageLock(user, 'm1', 'failed', 'boom');
      expect((await meta()).emailsUsed).toBe(1); // retries left: the slot stays held
      await store.acquireMessageLock(user, 'm1');
      await store.finalizeMessageLock(user, 'm1', 'failed', 'boom');
      await store.acquireMessageLock(user, 'm1');
      await store.finalizeMessageLock(user, 'm1', 'failed', 'boom');
      expect((await meta()).emailsUsed).toBe(1); // retry_count is 2 of 3: still not dead
      await store.acquireMessageLock(user, 'm1'); // third retry
      await store.finalizeMessageLock(user, 'm1', 'failed', 'boom');
      expect((await meta()).emailsUsed).toBe(0);
      expect((await store.acquireMessageLock(user, 'm1')).acquired).toBe(false); // dead
      expect((await meta()).emailsUsed).toBe(0); // and nothing is released twice
    });

    it('gives the slot back for a message whose last attempt crashed (lease expired at the retry limit)', async () => {
      await work('m1');
      await store.finalizeMessageLock(user, 'm1', 'failed', 'boom');
      await failTimes('m1', 2); // retry_count 2; still holds the slot
      expect(await store.reserveWorkSlot(user, 'm1')).toBe(true); // already held, no double count
      await store.acquireMessageLock(user, 'm1', 1); // retry 3, a 1 ms lease that nothing finalizes
      await new Promise((r) => setTimeout(r, 20));
      expect((await meta()).emailsUsed).toBe(1);
      expect((await store.acquireMessageLock(user, 'm1')).acquired).toBe(false);
      expect((await meta()).emailsUsed).toBe(0);
    });
  });

  describe('usage kept across Delete my data (hosted)', () => {
    const user = 'a@x.com';
    const meta = async (id = user) => (await store.getClientMeta(id))!;
    const signUp = (id = user) => store.saveClient(id, { email: id });
    /** An account with one slot used, one email triaged, one re-draft and the inference claimed. */
    const useSome = async () => {
      await signUp();
      await store.acquireMessageLock(user, 'm1');
      await store.chargeTriage(user, 'm1');
      await store.reserveWorkSlot(user, 'm1');
      await store.chargeRedraft(user);
      await store.claimOnboardingInference(user);
    };
    const used = { emailsUsed: 1, emailsTriaged: 1, triageDay: new Date().toISOString().slice(0, 10), redraftsUsed: 1, inferenceClaimed: true };
    const fresh = { emailsUsed: 0, emailsTriaged: 0, redraftsUsed: 0, inferenceClaimed: false };

    it('gives the counts back when the same fingerprint signs up again, once', async () => {
      await useSome();
      await store.deleteClient(user, { keepUsageAs: 'fp-a' });
      expect(await store.getClientMeta(user)).toBeNull();

      await signUp();
      await store.restoreUsage(user, 'fp-a');
      expect(await meta()).toMatchObject(used);

      // Consumed: a later manual reset is not undone by the next sign-in.
      await store.deleteClient(user);
      await signUp();
      await store.restoreUsage(user, 'fp-a');
      expect(await meta()).toMatchObject(fresh);
    });

    it('a different fingerprint starts fresh, and leaves the record for its owner', async () => {
      await useSome();
      await store.deleteClient(user, { keepUsageAs: 'fp-a' });

      await signUp('b@x.com');
      await store.restoreUsage('b@x.com', 'fp-b');
      expect(await meta('b@x.com')).toMatchObject(fresh);

      await signUp();
      await store.restoreUsage(user, 'fp-a');
      expect(await meta()).toMatchObject(used);
    });

    it('keeps the larger counts when an account is deleted twice before signing back in', async () => {
      await useSome();
      await store.deleteClient(user, { keepUsageAs: 'fp-a' });
      await signUp();
      await store.deleteClient(user, { keepUsageAs: 'fp-a' });
      await signUp();
      await store.restoreUsage(user, 'fp-a');
      expect(await meta()).toMatchObject(used);
    });
  });

  describe('model calls outside the email pipeline (hosted)', () => {
    const user = 'a@x.com';
    beforeEach(() => store.saveClient(user, { email: user, redraftLimit: 2 }));
    const meta = async () => (await store.getClientMeta(user))!;

    it('defaults to 10 re-drafts and an unclaimed inference', async () => {
      await store.saveClient('b@x.com', { email: 'b@x.com' });
      expect(await store.getClientMeta('b@x.com')).toMatchObject({ redraftLimit: 10, redraftsUsed: 0, inferenceClaimed: false });
    });

    it('charges a re-draft up to the limit, then refuses and counts nothing', async () => {
      expect(await store.chargeRedraft(user)).toBe(true);
      expect(await store.chargeRedraft(user)).toBe(true);
      expect(await store.chargeRedraft(user)).toBe(false);
      expect((await meta()).redraftsUsed).toBe(2);
      await store.saveClient(user, { redraftLimit: 3 });
      expect(await store.chargeRedraft(user)).toBe(true);
    });

    it('never goes over the re-draft limit under concurrency', async () => {
      const results = await Promise.all(Array.from({ length: 8 }, () => store.chargeRedraft(user)));
      expect(results.filter(Boolean)).toHaveLength(2);
      expect((await meta()).redraftsUsed).toBe(2);
    });

    it('lets the onboarding inference be claimed once, even concurrently', async () => {
      const results = await Promise.all(Array.from({ length: 5 }, () => store.claimOnboardingInference(user)));
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await store.claimOnboardingInference(user)).toBe(false);
      expect((await meta()).inferenceClaimed).toBe(true);
    });
  });

  describe('tenant sync lease', () => {
    beforeEach(() => store.saveClient('a@x.com', { email: 'a@x.com' }));

    it('claims once until the lease expires', async () => {
      expect(await store.claimTenantSync('a@x.com', 0.05)).toBe(true);
      expect(await store.claimTenantSync('a@x.com', 0.05)).toBe(false);
      await sleep(100);
      expect(await store.claimTenantSync('a@x.com', 90)).toBe(true);
      expect(await store.claimTenantSync('a@x.com', 90)).toBe(false);
    });

    it('returns false for an unknown client', async () => {
      expect(await store.claimTenantSync('ghost@x.com', 90)).toBe(false);
    });

    it('grants exactly one of many concurrent claims', async () => {
      const results = await Promise.all(Array.from({ length: 12 }, () => store.claimTenantSync('a@x.com', 90)));
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('releaseTenantSync lets the next claim succeed before the lease would expire', async () => {
      expect(await store.claimTenantSync('a@x.com', 90)).toBe(true);
      await store.releaseTenantSync('a@x.com');
      expect(await store.claimTenantSync('a@x.com', 90)).toBe(true);
      expect(await store.claimTenantSync('a@x.com', 90)).toBe(false);
    });

    it('releaseTenantSync on an unknown client is a no-op', async () => {
      await expect(store.releaseTenantSync('ghost@x.com')).resolves.toBeUndefined();
    });

    it('leases are per tenant', async () => {
      await store.saveClient('b@x.com', { email: 'b@x.com' });
      expect(await store.claimTenantSync('a@x.com', 90)).toBe(true);
      expect(await store.claimTenantSync('b@x.com', 90)).toBe(true);
    });
  });

  describe('legacy shims', () => {
    it('getClientsForWatchRenewal returns active clients with a missing or near expiry', async () => {
      const soon = Date.now() + 60 * 60 * 1000;
      const later = Date.now() + 7 * 24 * 60 * 60 * 1000;
      await approved('none@x.com');
      await approved('soon@x.com', { watchExpiration: soon });
      await approved('later@x.com', { watchExpiration: later });
      const ids = (await store.getClientsForWatchRenewal()).map((c) => c.id).sort();
      expect(ids).toEqual(['none@x.com', 'soon@x.com']);
    });

    it('listClients returns every client', async () => {
      await store.saveClient('p@x.com', { status: 'paused' });
      await approved('s@x.com');

      expect((await store.listClients()).map((c) => c.id).sort()).toEqual(['p@x.com', 's@x.com']);
    });
  });
});
