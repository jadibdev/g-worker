/**
 * Does a trace the worker stores reach the browser unchanged? Runs the real
 * `getClientData` action over a real store: `MemoryStore` always, `PgStore`
 * when TEST_DATABASE_URL points at a throwaway Postgres database.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from '@plaintextops/adk/services';
import type { TransitionalStore } from '@plaintextops/adk/services';
import { createDb } from '../../adk/src/db/client.ts';
import type { DbHandle } from '../../adk/src/db/client.ts';
import { runMigrations } from '../../adk/src/db/migrate.ts';
import { PgStore } from '../../adk/src/store/pgStore.ts';
import { trace } from './helpers/traceFixture';

const USER = 'trace-boundary@example.com';
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const mocks = vi.hoisted(() => ({
  services: { store: {} as unknown, cabinet: {}, ai: {} },
  processResponse: vi.fn(),
}));
// actions.ts destructures `store` on import, so hand it a stand-in that forwards to the current one.
vi.mock('@/lib/services', () => ({
  services: {
    ...mocks.services,
    store: new Proxy({}, { get: (_t, key) => {
      const store = mocks.services.store as Record<PropertyKey, unknown>;
      const member = store[key];
      return typeof member === 'function' ? member.bind(store) : member;
    } }),
  },
}));
vi.mock('@/lib/session', () => ({ getUserId: vi.fn(async () => USER) }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_noStore: vi.fn() }));
vi.mock('googleapis', () => ({ google: { gmail: vi.fn(() => ({})) } }));
vi.mock('@plaintextops/adk', () => ({
  GoogleOAuthClient: class {
    setRefreshToken() {}
    getClient() {
      return {};
    }
  },
  ContextGuard: class {
    processResponse = mocks.processResponse;
  },
  CorrectionProcessor: class {
    generalize = async (rule: string) => rule;
  },
}));

import { getClientData, getMetadata, submitContextRule } from '../src/app/actions';

async function checkBoundary(store: TransitionalStore) {
  mocks.services.store = store;
  await store.saveClient(USER, { email: USER, refreshToken: 'rt-secret' });
  await store.addActivity(USER, { id: 'draft_1', threadId: 't1', draftBody: 'Hi', trace });
  await store.addActivity(USER, { id: 'plain_1', description: 'No trace' });

  // Server actions serialize their result; traces are plain JSON, so this is equivalent.
  const data = JSON.parse(JSON.stringify(await getClientData()));
  const byId = Object.fromEntries(data.activities.map((a: { id: string }) => [a.id, a]));
  expect(byId.draft_1.trace).toEqual(trace);
  expect(byId.plain_1).not.toHaveProperty('trace');
  expect(JSON.stringify(data)).not.toContain('rt-secret');
  expect(await getMetadata()).not.toHaveProperty('activities');
}

describe('trace at the browser boundary', () => {
  it('reaches the browser from MemoryStore', () => checkBoundary(new MemoryStore()));

  describe.skipIf(!TEST_DATABASE_URL)('PgStore', () => {
    let handle: DbHandle;
    let store: PgStore;
    beforeAll(async () => {
      handle = createDb(TEST_DATABASE_URL!, { max: 2 });
      await runMigrations(handle.db);
      store = new PgStore(handle, { tokenKey: randomBytes(32).toString('hex') });
    }, 60_000);
    afterAll(async () => {
      await store?.deleteClient(USER);
      await handle?.close();
    });

    it('reaches the browser from PgStore', () => checkBoundary(store));
  });
});

describe('submitContextRule failure', () => {
  it('rethrows the original error', async () => {
    const store = new MemoryStore();
    mocks.services.store = store;
    await store.saveClient(USER, { email: USER, refreshToken: 'rt-secret' });
    await store.addActivity(USER, { id: 'amber_1', type: 'context_needed' });
    const original = new Error('model unavailable');
    mocks.processResponse.mockRejectedValueOnce(original);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(submitContextRule('amber_1', 'answer')).rejects.toBe(original);
    consoleError.mockRestore();
  });
});
