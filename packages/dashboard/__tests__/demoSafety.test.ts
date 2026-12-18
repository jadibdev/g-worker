import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * The demo-mode rule (spec §7): a DEMO_MODE=1 deployment can't reach Gmail, a
 * database or a model, whatever the visitor sends. This file checks the guard
 * on each server entry point on its own: `@/lib/services` is replaced by spies
 * here, so the services guard (tested in demoMode.test.ts) can't hide a
 * missing guard in an action or route.
 */

const mocks = vi.hoisted(() => {
  const fns: Record<string, ReturnType<typeof vi.fn>> = {};
  return {
    fns,
    /** Any store or Cabinet method, created on first use. */
    store: new Proxy(fns, { get: (target, prop: string) => (target[prop] ??= vi.fn().mockResolvedValue(null)) }),
    serviceReads: [] as string[],
    oauthClients: 0,
    gmailClients: 0,
    scanBatches: 0,
  };
});

vi.mock('@/lib/services', () => ({
  services: {
    get config() {
      mocks.serviceReads.push('config');
      return {
        appUrl: 'http://localhost:3000',
        sessionSecret: 'k'.repeat(40),
        allowedEmails: ['owner@example.com'],
        google: { clientId: 'id', clientSecret: 'secret', redirectUri: 'http://localhost:3000/api/auth/callback' },
        worker: {},
      };
    },
    get store() {
      mocks.serviceReads.push('store');
      return mocks.store;
    },
    get cabinet() {
      mocks.serviceReads.push('cabinet');
      return mocks.store;
    },
    get ai() {
      mocks.serviceReads.push('ai');
      return {};
    },
    getServices() {
      mocks.serviceReads.push('getServices');
      return {};
    },
  },
}));

vi.mock('@/lib/session', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/session')>()),
  getUserId: vi.fn().mockResolvedValue('owner@example.com'),
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), unstable_noStore: vi.fn() }));

vi.mock('@g-worker/adk', () => ({
  GoogleOAuthClient: vi.fn().mockImplementation(function () {
    mocks.oauthClients += 1;
    return {
      SCOPES: [],
      setRefreshToken: vi.fn(),
      getClient: vi.fn(),
      getAuthUrl: vi.fn(() => 'https://accounts.google.com/o/oauth2/auth'),
      getTokensFromCode: vi.fn(),
    };
  }),
  GmailUtils: { makeEmail: vi.fn(() => 'raw'), extractEmail: vi.fn((v: string) => v), getMimeType: vi.fn() },
  ContextGuard: vi.fn(),
  CorrectionProcessor: vi.fn(),
  parseAttachment: vi.fn(),
}));
vi.mock('@g-worker/adk/services', () => ({ isEmailAllowed: vi.fn(() => true) }));
vi.mock('@googleapis/gmail', () => ({
  gmail: vi.fn(() => {
    mocks.gmailClients += 1;
    return { users: { drafts: { create: vi.fn(), update: vi.fn(), send: vi.fn() }, watch: vi.fn() } };
  }),
}));

vi.mock('gmail-worker/lib/scanBatch.js', () => ({
  runScanBatch: vi.fn(async () => {
    mocks.scanBatches += 1;
    return { status: 'synced', processed: 0, failed: 0, deferred: 0, done: true, allowanceExhausted: false };
  }),
}));

import * as actions from '../src/app/actions';
import * as cabinetActions from '../src/app/cabinetActions';
import { GET as startLogin } from '../src/app/api/auth/google/route';
import { GET as callback } from '../src/app/api/auth/callback/route';
import { GET as health } from '../src/app/api/health/route';
import { POST as scan } from '../src/app/api/scan/route';
import { DemoModeError } from '../src/lib/demoMode';

/** Every export of both 'use server' modules: a new action is covered without editing this file. */
type ServerAction = (...args: unknown[]) => Promise<unknown>;
const serverActions: [string, ServerAction][] = [
  ...Object.entries(actions).map(([name, fn]): [string, unknown] => [`actions.${name}`, fn]),
  ...Object.entries(cabinetActions).map(([name, fn]): [string, unknown] => [`cabinetActions.${name}`, fn]),
].filter((entry): entry is [string, ServerAction] => typeof entry[1] === 'function');

/** Plausible arguments, so that without a guard each action would get as far as the store. */
const ARGS: Record<string, unknown[]> = {
  'actions.updateWorkerStatus': [true],
  'actions.updateTone': ['Friendly'],
  'actions.setMarkAsRead': [true],
  'actions.saveBusinessContext': [{ businessName: 'X' }],
  'actions.deleteMyData': ['DELETE'],
  'actions.submitContextRule': ['amber_1', 'answer', []],
  'actions.submitPositiveFeedback': ['a1'],
  'actions.submitCorrectionRule': ['a1', 'rule'],
  'actions.approveAndSendDraft': ['a1', 'body'],
  'cabinetActions.removeFromCabinet': ['file_1'],
  'cabinetActions.hardDeleteFromCabinet': ['file_1'],
};
const uploadForm = () => {
  const form = new FormData();
  form.append('file', new File(['x'], 'x.txt', { type: 'text/plain' }));
  return form;
};
const argsFor = (name: string): unknown[] => (name === 'cabinetActions.uploadToCabinet' ? [uploadForm()] : (ARGS[name] ?? []));

/** Nothing that leads to Gmail, the database, the Cabinet or the model was touched. */
function expectNothingReached() {
  // actions.ts takes `store` and `cabinet` from `services` at import, so their calls are checked too.
  expect(Object.entries(mocks.fns).filter(([, fn]) => fn.mock.calls.length > 0).map(([name]) => name)).toEqual([]);
  expect(mocks.serviceReads).toEqual([]);
  expect(mocks.oauthClients).toBe(0);
  expect(mocks.gmailClients).toBe(0);
  expect(mocks.scanBatches).toBe(0);
}

beforeEach(() => {
  for (const name of Object.keys(mocks.fns)) delete mocks.fns[name];
  mocks.serviceReads.length = 0;
  mocks.scanBatches = 0;
  mocks.oauthClients = 0;
  mocks.gmailClients = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('demo mode: server actions', () => {
  describe.each([
    ['DEMO_MODE', 'DEMO_MODE'],
    ['NEXT_PUBLIC_DEMO_MODE (inlined at build)', 'NEXT_PUBLIC_DEMO_MODE'],
  ])('with %s=1', (_label, variable) => {
    it.each(serverActions)('%s refuses with a DemoModeError before reaching anything', async (name, fn) => {
      vi.stubEnv(variable, '1');
      await expect(fn(...argsFor(name))).rejects.toThrow(DemoModeError);
      await expect(fn(...argsFor(name))).rejects.toThrow(/^Demo mode: this server action is disabled/);
      expectNothingReached();
    });
  });

  it('refuses all 16 server actions, and only in demo mode', async () => {
    expect(serverActions.map(([name]) => name).sort()).toEqual([
      'actions.approveAndSendDraft',
      'actions.deleteMyData',
      'actions.disconnectClient',
      'actions.getClientData',
      'actions.getMetadata',
      'actions.saveBusinessContext',
      'actions.setMarkAsRead',
      'actions.submitContextRule',
      'actions.submitCorrectionRule',
      'actions.submitPositiveFeedback',
      'actions.updateTone',
      'actions.updateWorkerStatus',
      'cabinetActions.getCabinetItems',
      'cabinetActions.hardDeleteFromCabinet',
      'cabinetActions.removeFromCabinet',
      'cabinetActions.uploadToCabinet',
    ]);
    vi.stubEnv('DEMO_MODE', '1');
    for (const [name, fn] of serverActions) await expect(fn(...argsFor(name)), name).rejects.toThrow(DemoModeError);
    expectNothingReached();

    // Normal mode is unchanged: the same call reaches the store.
    vi.stubEnv('DEMO_MODE', '');
    await actions.updateTone('Friendly');
    expect(mocks.store.saveClient).toHaveBeenCalledWith('owner@example.com', { tone: 'Friendly' });
  });
});

describe('demo mode: route handlers', () => {
  const callbackRequest = () =>
    new NextRequest('http://localhost:3000/api/auth/callback?code=c&state=s', { headers: { cookie: 'oauth_state=s' } });

  it.each([
    ['GET /api/auth/google', () => startLogin()],
    ['GET /api/auth/callback', () => callback(callbackRequest())],
  ])('%s answers 403 with the reason and never builds an OAuth client', async (_name, call) => {
    vi.stubEnv('DEMO_MODE', '1');
    const res = await call();
    expect(res.status).toBe(403);
    expect(res.headers.get('location')).toBeNull();
    expect(await res.text()).toMatch(/^Demo mode: Google sign-in is disabled/);
    expectNothingReached();
  });

  it('GET /api/auth/google refuses in demo mode and still redirects to Google otherwise', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    expect((await startLogin()).status).toBe(403);
    vi.stubEnv('DEMO_MODE', '');
    const res = await startLogin();
    expect(res.status).toBe(307);
    expect(mocks.oauthClients).toBe(1);
  });

  it('POST /api/scan answers 403 in demo mode and never reaches the mailbox, and runs a batch otherwise', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    const res = await scan();
    expect(res.status).toBe(403);
    expect(await res.text()).toMatch(/^Demo mode: Scan & draft is disabled/);
    expectNothingReached();

    vi.stubEnv('DEMO_MODE', '');
    expect((await scan()).status).toBe(200);
    expect(mocks.scanBatches).toBe(1);
  });

  it('GET /api/health answers ok without building the services in demo mode, and builds them otherwise', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    const demo = health();
    expect(demo.status).toBe(200);
    expect(await demo.text()).toBe('ok demo');
    expectNothingReached();

    vi.stubEnv('DEMO_MODE', '');
    const normal = health();
    expect(await normal.text()).toBe('ok');
    expect(mocks.serviceReads).toEqual(['getServices']);
  });
});
