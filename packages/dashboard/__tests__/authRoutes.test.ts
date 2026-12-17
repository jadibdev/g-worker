import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getTokensFromCode: vi.fn(),
  revokeToken: vi.fn(),
  getAuthUrl: vi.fn(),
  getClient: vi.fn(),
  saveClient: vi.fn(),
  updateWatchStatus: vi.fn(),
  restoreUsage: vi.fn(),
  watch: vi.fn(),
  fetch: vi.fn(),
  profile: vi.fn(),
  worker: vi.fn(),
  config: {} as any,
}));

const baseConfig = () => ({
  appUrl: 'http://localhost:3000',
  sessionSecret: 'k'.repeat(40),
  allowedEmails: ['owner@example.com', 'second@example.com'],
  google: { clientId: 'id', clientSecret: 'secret', redirectUri: 'http://localhost:3000/api/auth/callback' },
  sync: { intervalSeconds: 60 },
  worker: { url: 'http://worker:8080', apiKey: 'worker-key' },
});

vi.mock('@/lib/services', () => ({
  services: {
    get config() {
      return mocks.config;
    },
    store: { getClient: mocks.getClient, saveClient: mocks.saveClient, updateWatchStatus: mocks.updateWatchStatus, restoreUsage: mocks.restoreUsage },
    ai: {},
  },
}));

vi.mock('@g-worker/adk', () => ({
  GoogleOAuthClient: vi.fn().mockImplementation(function () { return {
    SCOPES: ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.compose'],
    getAuthUrl: mocks.getAuthUrl,
    getTokensFromCode: mocks.getTokensFromCode,
    revokeToken: mocks.revokeToken,
    getClient: () => ({}),
  }; }),
}));

// The real allow-list check, without loading the rest of the adk services entry.
vi.mock('@g-worker/adk/services', async () => {
  const { isEmailAllowed } = await import('../../adk/src/config.ts');
  return { isEmailAllowed };
});

vi.mock('@googleapis/gmail', () => ({
  gmail: () => ({ users: { watch: mocks.watch } }),
}));

import { GET as startLogin } from '../src/app/api/auth/google/route';
import { GET as callback } from '../src/app/api/auth/callback/route';
import { verifySession, SESSION_MAX_AGE_SECONDS } from '../src/lib/session';
import { OAUTH_STATE_COOKIE } from '../src/lib/oauthState';
import { usageFingerprint } from '../src/lib/usageFingerprint';

const CALLBACK = 'http://localhost:3000/api/auth/callback';

function callbackRequest({ state, cookie, code = 'auth-code' }: { state?: string; cookie?: string; code?: string }) {
  const url = new URL(CALLBACK);
  if (code) url.searchParams.set('code', code);
  if (state !== undefined) url.searchParams.set('state', state);
  const headers: Record<string, string> = cookie !== undefined ? { cookie: `${OAUTH_STATE_COOKIE}=${cookie}` } : {};
  return new NextRequest(url, { headers });
}

function signedInAs(email: string) {
  mocks.profile.mockResolvedValue({ emailAddress: email });
}

/** The worker POSTs the callback made, as `{ url, headers, body }`. */
function workerCalls() {
  return mocks.fetch.mock.calls
    .filter(([url]) => String(url).includes('/scan-onboarding'))
    .map(([url, init]) => ({ url: String(url), headers: init.headers, body: JSON.parse(init.body) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config = baseConfig();
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.fetch.mockImplementation(async (url: string) => {
    if (String(url).includes('/scan-onboarding')) return mocks.worker(url);
    return { json: async () => mocks.profile() };
  });
  mocks.worker.mockResolvedValue({ ok: true, status: 202 });
  mocks.getAuthUrl.mockImplementation(
    (_scopes: string[], state: string) => `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
  );
  mocks.getTokensFromCode.mockResolvedValue({ access_token: 'at', refresh_token: 'rt' });
  mocks.getClient.mockResolvedValue(null);
  mocks.watch.mockResolvedValue({ data: { historyId: '1', expiration: '0' } });
  signedInAs('owner@example.com');
});

/** Starts a login and returns the state nonce it stored. */
async function issuedState(): Promise<string> {
  const res = await startLogin();
  return res.cookies.get(OAUTH_STATE_COOKIE)!.value;
}

describe('GET /api/auth/google', () => {
  it('stores a fresh state nonce in a short-lived httpOnly cookie and sends it to Google', async () => {
    const res = await startLogin();
    const cookie = res.cookies.get(OAUTH_STATE_COOKIE)!;

    expect(res.status).toBe(307);
    expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/api/auth/callback', maxAge: 600 });
    expect(new URL(res.headers.get('location')!).searchParams.get('state')).toBe(cookie.value);

    expect(await issuedState()).not.toBe(cookie.value);
  });
});

describe('GET /api/auth/callback: state nonce (F2)', () => {
  it('rejects a missing state parameter', async () => {
    const res = await callback(callbackRequest({ cookie: await issuedState() }));

    expect(res.status).toBe(400);
    expect(mocks.getTokensFromCode).not.toHaveBeenCalled();
    expect(res.cookies.get('__session')).toBeUndefined();
  });

  it('rejects a missing state cookie', async () => {
    const res = await callback(callbackRequest({ state: 'abc' }));

    expect(res.status).toBe(400);
    expect(mocks.getTokensFromCode).not.toHaveBeenCalled();
  });

  it('rejects a mismatched state', async () => {
    const state = await issuedState();
    const res = await callback(callbackRequest({ state: `${state.slice(0, -1)}${state.endsWith('x') ? 'y' : 'x'}`, cookie: state }));

    expect(res.status).toBe(400);
    expect(await res.text()).toContain('could not be verified');
    expect(mocks.getTokensFromCode).not.toHaveBeenCalled();
    expect(mocks.saveClient).not.toHaveBeenCalled();
  });

  it('accepts a matching state once and clears it, so a reused state is rejected', async () => {
    const state = await issuedState();

    const first = await callback(callbackRequest({ state, cookie: state }));
    expect(first.status).toBe(307);
    expect(first.cookies.get(OAUTH_STATE_COOKIE)).toMatchObject({ value: '', maxAge: 0, path: '/api/auth/callback' });

    // The browser drops the cleared cookie, so replaying the same state (and code) fails.
    const replay = await callback(callbackRequest({ state }));
    expect(replay.status).toBe(400);
    expect(mocks.getTokensFromCode).toHaveBeenCalledTimes(1);
  });

  it('clears the state cookie on a rejection too', async () => {
    const state = await issuedState();
    const res = await callback(callbackRequest({ state: 'wrong', cookie: state }));

    expect(res.cookies.get(OAUTH_STATE_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });
});

describe('GET /api/auth/callback: ALLOWED_EMAILS', () => {
  it('rejects an email not in ALLOWED_EMAILS with a clear page, storing nothing and revoking the grant', async () => {
    signedInAs('stranger@example.com');
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('stranger@example.com');
    expect(body).toContain('ALLOWED_EMAILS');
    expect(mocks.getClient).not.toHaveBeenCalled();
    expect(mocks.saveClient).not.toHaveBeenCalled();
    expect(workerCalls()).toEqual([]);
    expect(mocks.watch).not.toHaveBeenCalled();
    expect(mocks.revokeToken).toHaveBeenCalledWith('rt');
    expect(res.cookies.get('__session')).toBeUndefined();
  });

  it('rejects a profile with no email address', async () => {
    mocks.profile.mockResolvedValue({ error: { code: 401 } });
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(403);
    expect(mocks.saveClient).not.toHaveBeenCalled();
  });

  it('escapes the email in the rejection page', async () => {
    signedInAs('<script>x</script>@example.com');
    const state = await issuedState();

    const body = await (await callback(callbackRequest({ state, cookie: state }))).text();

    expect(body).not.toContain('<script>x</script>');
    expect(body).toContain('&lt;script&gt;');
  });

  it('accepts an allowed email in any case, marks it approved and sets an expiring session', async () => {
    signedInAs('Second@Example.COM');
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:3000/');
    expect(mocks.saveClient).toHaveBeenCalledWith(
      'second@example.com',
      expect.objectContaining({ refreshToken: 'rt', status: 'approved', email: 'Second@Example.COM' }),
    );
    expect(mocks.saveClient.mock.calls[0][1]).not.toHaveProperty('trialStartedAt');

    const session = res.cookies.get('__session')!;
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: SESSION_MAX_AGE_SECONDS });
    expect(session.value.split('|')).toHaveLength(4);
    expect(verifySession(session.value)).toBe('second@example.com');
    expect(mocks.revokeToken).not.toHaveBeenCalled();
  });

  it('keeps an existing hired status', async () => {
    mocks.getClient.mockResolvedValue({ status: 'hired', businessContext: {} });
    const state = await issuedState();

    await callback(callbackRequest({ state, cookie: state }));

    expect(mocks.saveClient).toHaveBeenCalledWith('owner@example.com', expect.objectContaining({ status: 'hired' }));
  });
});

describe('GET /api/auth/callback: OPEN_SIGNUP (hosted)', () => {
  it('creates an account for any Google account that completes sign-in', async () => {
    mocks.config = { ...baseConfig(), allowedEmails: [], openSignup: true, usageFingerprintKey: 'f'.repeat(32) };
    signedInAs('Stranger@Example.com');
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(307);
    expect(mocks.saveClient).toHaveBeenCalledWith(
      'stranger@example.com',
      expect.objectContaining({ refreshToken: 'rt', status: 'approved' }),
    );
    expect(verifySession(res.cookies.get('__session')!.value)).toBe('stranger@example.com');
    expect(mocks.revokeToken).not.toHaveBeenCalled();
    // A deleted account that returns gets its used counts back, after the row exists.
    expect(mocks.restoreUsage).toHaveBeenCalledWith('stranger@example.com', usageFingerprint('f'.repeat(32), 'stranger@example.com'));
    expect(mocks.saveClient.mock.invocationCallOrder[0]).toBeLessThan(mocks.restoreUsage.mock.invocationCallOrder[0]);
  });

  it('still refuses an account with no Gmail address', async () => {
    mocks.config = { ...baseConfig(), allowedEmails: [], openSignup: true };
    mocks.profile.mockResolvedValue({ error: { code: 401 } });
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(403);
    expect(mocks.saveClient).not.toHaveBeenCalled();
  });

  it('keeps refusing strangers when the flag is off (self-hosted)', async () => {
    mocks.config = { ...baseConfig(), openSignup: false };
    signedInAs('stranger@example.com');
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(403);
    expect(mocks.saveClient).not.toHaveBeenCalled();
  });
});

describe('GET /api/auth/callback: onboarding scan (F4)', () => {
  it('asks the worker for the scan instead of running it in the web tier', async () => {
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(307);
    expect(mocks.saveClient).toHaveBeenCalledWith('owner@example.com', { scanStatus: 'scanning', scanProgress: 0 });
    expect(workerCalls()).toEqual([
      {
        url: 'http://worker:8080/scan-onboarding',
        headers: expect.objectContaining({ 'x-api-key': 'worker-key', 'Content-Type': 'application/json' }),
        body: { userId: 'owner@example.com' },
      },
    ]);
  });

  it.each([
    ['the worker answers an error', () => mocks.worker.mockResolvedValue({ ok: false, status: 500 })],
    ['the worker is unreachable', () => mocks.worker.mockRejectedValue(new Error('ECONNREFUSED'))],
  ])('still logs the user in when %s, leaving a scanStatus the worker resumes', async (_name, setup) => {
    setup();
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:3000/');
    expect(verifySession(res.cookies.get('__session')!.value)).toBe('owner@example.com');
    const scanWrites = mocks.saveClient.mock.calls.filter(([, data]) => 'scanStatus' in data);
    expect(scanWrites).toEqual([['owner@example.com', { scanStatus: 'scanning', scanProgress: 0 }]]);
  });

  it('skips the request when WORKER_URL is not configured', async () => {
    mocks.config.worker = {};
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(307);
    expect(workerCalls()).toEqual([]);
  });

  it('leaves the scan to the first Scan & draft call where no worker runs', async () => {
    mocks.config.onboardOnDemand = true;
    const state = await issuedState();

    await callback(callbackRequest({ state, cookie: state }));

    expect(workerCalls()).toEqual([]);
    const scanWrites = mocks.saveClient.mock.calls.filter(([, data]) => 'scanStatus' in data);
    expect(scanWrites).toEqual([['owner@example.com', { scanStatus: 'pending', scanProgress: 0 }]]);
  });

  it('does not request a scan for a client that already has business context', async () => {
    mocks.getClient.mockResolvedValue({ status: 'approved', businessContext: { businessName: 'Oasis' } });
    const state = await issuedState();

    await callback(callbackRequest({ state, cookie: state }));

    expect(workerCalls()).toEqual([]);
    expect(mocks.saveClient).toHaveBeenCalledWith('owner@example.com', { scanStatus: 'complete' });
  });
});

describe('GET /api/auth/callback: Gmail watch', () => {
  it('makes no watch call in poll-only mode', async () => {
    const state = await issuedState();

    await callback(callbackRequest({ state, cookie: state }));

    expect(mocks.watch).not.toHaveBeenCalled();
    expect(mocks.updateWatchStatus).not.toHaveBeenCalled();
  });

  it('in push mode watches the configured topic and saves only the expiration, never historyId', async () => {
    mocks.config.sync = { intervalSeconds: 60, pubsubTopic: 'projects/me/topics/gmail' };
    mocks.watch.mockResolvedValue({ data: { historyId: '999999', expiration: '1800000000000' } });
    const state = await issuedState();

    await callback(callbackRequest({ state, cookie: state }));

    expect(mocks.watch).toHaveBeenCalledWith({
      userId: 'me',
      requestBody: { labelIds: ['INBOX'], topicName: 'projects/me/topics/gmail' },
    });
    expect(mocks.saveClient).toHaveBeenCalledWith('owner@example.com', { watchExpiration: '1800000000000' });
    expect(mocks.updateWatchStatus).not.toHaveBeenCalled();
    for (const [, data] of mocks.saveClient.mock.calls) {
      expect(data).not.toHaveProperty('historyId');
    }
  });

  it('still logs the user in when the watch call fails', async () => {
    mocks.config.sync = { intervalSeconds: 60, pubsubTopic: 'projects/me/topics/gmail' };
    mocks.watch.mockRejectedValue(new Error('topic not found'));
    const state = await issuedState();

    const res = await callback(callbackRequest({ state, cookie: state }));

    expect(res.status).toBe(307);
    expect(res.cookies.get('__session')).toBeDefined();
  });
});
