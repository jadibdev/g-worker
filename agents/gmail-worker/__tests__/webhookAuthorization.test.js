import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';

// Pre-set NODE_ENV to prevent server auto-listening during import
process.env.NODE_ENV = 'test';

import { server, services, workerHooks, setScheduler, getScheduler, runTenantSync, shutdownWorker } from '../index.js';
import { verifyPushToken, renewWatches, WebhookAuthError } from '../lib/pubsub.js';
import { MemoryStore } from '@plaintextops/adk/services';
import { createFakeGmail, createFakeAI, approvedClient } from './helpers/fakeGmail.js';

const AUDIENCE = 'https://worker.example.com/webhook';
const PUSH_SA = 'gmail-push@my-project.iam.gserviceaccount.com';
const PUSH_SYNC = { intervalSeconds: 60, pubsubTopic: 'projects/p/topics/gmail', pubsubPushServiceAccount: PUSH_SA, webhookAudience: AUDIENCE };
const POLL_SYNC = { intervalSeconds: 60 };
const USER = 'owner@example.com';

/** A verifier standing in for google-auth-library: each token string maps to its claims. */
const fakeVerifier = (tokens) => ({
  verifyIdToken: vi.fn(async ({ idToken }) => {
    if (!(idToken in tokens)) throw new Error('Invalid token signature');
    return { getPayload: () => tokens[idToken] };
  }),
});
const validClaims = { aud: AUDIENCE, email: PUSH_SA, email_verified: true };

/** Sends a request through the server's handler and resolves with { status, body }. */
function request({ method = 'POST', url, headers = {}, body }) {
  const req = new EventEmitter();
  Object.assign(req, { method, url, headers });
  return new Promise((resolve) => {
    let status;
    const res = {
      headersSent: false,
      writeHead: vi.fn((s) => {
        status = s;
        res.headersSent = true;
      }),
      end: vi.fn((b) => resolve({ status, body: b })),
    };
    server.emit('request', req, res);
    if (body !== undefined) req.emit('data', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    req.emit('end');
  });
}

const pushBody = (emailAddress) => ({
  message: { data: Buffer.from(JSON.stringify({ emailAddress, historyId: '1005' })).toString('base64') },
});

describe('worker HTTP routes', () => {
  let store;
  let fake;
  let ai;
  let scheduler;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    fake = createFakeGmail();
    ai = createFakeAI();
    scheduler = { trigger: vi.fn(async () => ({})), tick: vi.fn(async () => []), stop: vi.fn(async () => {}) };
    setScheduler(scheduler);
    workerHooks.gmailFor = () => fake.gmail;
    workerHooks.runInboxScan = vi.fn(async () => {});
    workerHooks.pushVerifier = fakeVerifier({ good: validClaims });
    process.env.WORKER_API_KEY = 'worker-key';
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setScheduler(undefined);
  });

  const useConfig = (sync) => services.setServices({ config: { sync }, store, cabinet: {}, ai });

  it('GET /health answers without auth', async () => {
    useConfig(POLL_SYNC);
    expect(await request({ method: 'GET', url: '/health' })).toEqual({ status: 200, body: 'ok' });
  });

  describe('POST /webhook', () => {
    it('does not exist in poll-only mode (no GMAIL_PUBSUB_TOPIC)', async () => {
      useConfig(POLL_SYNC);
      const res = await request({ url: '/webhook', headers: { authorization: 'Bearer good' }, body: pushBody(USER) });

      expect(res.status).toBe(404);
      expect(workerHooks.pushVerifier.verifyIdToken).not.toHaveBeenCalled();
      expect(scheduler.trigger).not.toHaveBeenCalled();
    });

    it.each([
      ['no Authorization header', {}],
      ['a token Google did not sign', { authorization: 'Bearer forged' }],
      ['a non-bearer scheme', { authorization: 'Basic good' }],
    ])('rejects a push with %s (401), even outside production', async (_label, headers) => {
      useConfig(PUSH_SYNC);
      const res = await request({ url: '/webhook', headers, body: pushBody(USER) });

      expect(res.status).toBe(401);
      expect(scheduler.trigger).not.toHaveBeenCalled();
    });

    it('verifies against the configured audience, never one built from the Host header', async () => {
      useConfig(PUSH_SYNC);
      await request({ url: '/webhook', headers: { authorization: 'Bearer good', host: 'evil.example.com' }, body: pushBody(USER) });

      expect(workerHooks.pushVerifier.verifyIdToken).toHaveBeenCalledWith({ idToken: 'good', audience: AUDIENCE });
    });

    it('rejects a valid Google token from another service account (F3)', async () => {
      useConfig(PUSH_SYNC);
      workerHooks.pushVerifier = fakeVerifier({ other: { ...validClaims, email: 'someone@gmail.com' } });

      const res = await request({ url: '/webhook', headers: { authorization: 'Bearer other' }, body: pushBody(USER) });

      expect(res.status).toBe(401);
      expect(scheduler.trigger).not.toHaveBeenCalled();
    });

    it('accepts a valid push and triggers that tenant\'s sync', async () => {
      useConfig(PUSH_SYNC);
      const res = await request({ url: '/webhook', headers: { authorization: 'Bearer good' }, body: pushBody('Owner@Example.com') });

      expect(res).toEqual({ status: 200, body: 'OK' });
      expect(scheduler.trigger).toHaveBeenCalledWith(USER);
    });

    it('acks but ignores a push for an address that is not an active client', async () => {
      useConfig(PUSH_SYNC);
      await store.saveClient('pending@example.com', { email: 'pending@example.com', status: 'pending_approval', refreshToken: 't', workerActive: true });

      const res = await request({ url: '/webhook', headers: { authorization: 'Bearer good' }, body: pushBody('pending@example.com') });

      expect(res.status).toBe(200);
      expect(scheduler.trigger).not.toHaveBeenCalled();
    });

    it('answers 400 to an authenticated push without an emailAddress', async () => {
      useConfig(PUSH_SYNC);
      const res = await request({ url: '/webhook', headers: { authorization: 'Bearer good' }, body: { message: { data: '' } } });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /scan-onboarding (F4)', () => {
    beforeEach(() => useConfig(POLL_SYNC));

    it('requires the worker API key', async () => {
      const res = await request({ url: '/scan-onboarding', headers: { 'x-api-key': 'wrong-key!' }, body: { userId: USER } });
      expect(res.status).toBe(401);
      expect(workerHooks.runInboxScan).not.toHaveBeenCalled();
    });

    it('answers 202 at once and runs the scan in the background', async () => {
      let finish;
      workerHooks.runInboxScan.mockImplementation(() => new Promise((r) => (finish = r)));

      const res = await request({ url: '/scan-onboarding', headers: { 'x-api-key': 'worker-key' }, body: { userId: USER } });

      expect(res).toEqual({ status: 202, body: JSON.stringify({ status: 'started' }) });
      expect(workerHooks.runInboxScan).toHaveBeenCalledWith(expect.objectContaining({ id: USER, refreshToken: 'refresh-token' }));

      // A second request while it runs doesn't start another scan.
      const again = await request({ url: '/scan-onboarding', headers: { 'x-api-key': 'worker-key' }, body: { userId: USER } });
      expect(again).toEqual({ status: 202, body: JSON.stringify({ status: 'already running' }) });
      expect(workerHooks.runInboxScan).toHaveBeenCalledTimes(1);
      finish();
    });

    it('answers 400 without a userId, 404 for an unknown client and 409 without a Gmail connection', async () => {
      await store.saveClient('nogmail@example.com', { email: 'nogmail@example.com', status: 'approved' });
      const key = { 'x-api-key': 'worker-key' };

      expect((await request({ url: '/scan-onboarding', headers: key, body: {} })).status).toBe(400);
      expect((await request({ url: '/scan-onboarding', headers: key, body: 'not json' })).status).toBe(400);
      expect((await request({ url: '/scan-onboarding', headers: key, body: { userId: 'ghost@example.com' } })).status).toBe(404);
      expect((await request({ url: '/scan-onboarding', headers: key, body: { userId: 'nogmail@example.com' } })).status).toBe(409);
      expect(workerHooks.runInboxScan).not.toHaveBeenCalled();
    });
  });

  it('POST /scan with the API key starts a sync pass (202)', async () => {
    useConfig(POLL_SYNC);
    expect((await request({ url: '/scan', headers: { 'x-api-key': 'worker-key' } })).status).toBe(202);
    expect(scheduler.tick).toHaveBeenCalled();
    expect((await request({ url: '/scan', headers: {} })).status).toBe(401);
  });

  it('the removed Cloud Scheduler routes are gone', async () => {
    useConfig(POLL_SYNC);
    expect((await request({ method: 'GET', url: '/renew-watches', headers: { 'x-api-key': 'worker-key' } })).status).toBe(404);
    expect((await request({ method: 'GET', url: '/', headers: { 'x-api-key': 'worker-key' } })).status).toBe(404);
  });
});

describe('poll-only vs push mode: Gmail watches', () => {
  let store;
  let fake;

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    fake = createFakeGmail();
    workerHooks.gmailFor = () => fake.gmail;
    setScheduler(undefined);
  });
  afterEach(async () => {
    await getScheduler().stop();
    setScheduler(undefined);
    vi.restoreAllMocks();
  });

  const startWorker = async (sync) => {
    services.setServices({ config: { sync }, store, cabinet: {}, ai: createFakeAI() });
    getScheduler().start();
    await vi.waitFor(() => expect(fake.gmail.users.getProfile).toHaveBeenCalled()); // first sync pass ran
  };

  it('poll-only mode never calls users.watch', async () => {
    await startWorker(POLL_SYNC);
    await getScheduler().tick();

    expect(fake.gmail.users.watch).not.toHaveBeenCalled();
    expect((await store.getClientMeta(USER)).historyId).toBe(String(fake.state.historyId));
  });

  it('push mode renews the watch on start without touching the stored historyId', async () => {
    await store.updateWatchStatus(USER, '42', undefined);
    fake.state.minHistoryId = 50; // so the sync pass falls back to the inbox; historyId comes from the profile

    services.setServices({ config: { sync: PUSH_SYNC }, store, cabinet: {}, ai: createFakeAI() });
    getScheduler().start();
    await vi.waitFor(() => expect(fake.gmail.users.watch).toHaveBeenCalledTimes(1));

    expect(fake.gmail.users.watch).toHaveBeenCalledWith({ userId: 'me', requestBody: { labelIds: ['INBOX'], topicName: PUSH_SYNC.pubsubTopic } });
    expect((await store.getClientMeta(USER)).watchExpiration).toBeTruthy();
  });
});

describe('verifyPushToken (F3)', () => {
  const opts = (verifier) => ({ audience: AUDIENCE, serviceAccountEmail: PUSH_SA, verifier });

  it('returns the claims of a valid token', async () => {
    await expect(verifyPushToken('Bearer good', opts(fakeVerifier({ good: validClaims })))).resolves.toEqual(validClaims);
  });

  it.each([
    ['an unverified email', { ...validClaims, email_verified: false }],
    ['another audience', { ...validClaims, aud: 'https://elsewhere/webhook' }],
    ['another account', { ...validClaims, email: 'attacker@gmail.com' }],
  ])('rejects %s', async (_label, claims) => {
    await expect(verifyPushToken('Bearer t', opts(fakeVerifier({ t: claims })))).rejects.toBeInstanceOf(WebhookAuthError);
  });

  it('fails closed when push mode is not configured', async () => {
    await expect(verifyPushToken('Bearer good', { verifier: fakeVerifier({ good: validClaims }) })).rejects.toThrow('not configured');
  });
});

describe('renewWatches', () => {
  it('isolates failures per tenant and writes only the expiration', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = new MemoryStore();
    await store.saveClient('a@x.com', approvedClient({ email: 'a@x.com', historyId: '7' }));
    await store.saveClient('b@x.com', approvedClient({ email: 'b@x.com' }));
    const good = createFakeGmail().gmail;
    const bad = { users: { watch: vi.fn().mockRejectedValue(new Error('quota')) } };

    const result = await renewWatches({ store, gmailFor: (c) => (c.id === 'a@x.com' ? good : bad), topic: 'projects/p/topics/t' });

    expect(result).toEqual({ renewed: 1, due: 2 });
    const a = await store.getClientMeta('a@x.com');
    expect(a.historyId).toBe('7');
    expect(a.watchExpiration).toBeTruthy();
    vi.restoreAllMocks();
  });
});

describe('runTenantSync wiring', () => {
  it('passes the worker services through to processEmail', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const store = new MemoryStore();
    await store.saveClient(USER, approvedClient());
    const fake = createFakeGmail();
    const ai = createFakeAI();
    fake.deliver({ id: 'm1' });
    workerHooks.gmailFor = () => fake.gmail;
    services.setServices({ config: { sync: POLL_SYNC, ai: { models: { fast: 'f', smart: 's' } } }, store, cabinet: {}, ai });

    const result = await runTenantSync(USER);

    expect(result).toMatchObject({ status: 'synced', processed: 1 });
    expect(ai.triageEmail).toHaveBeenCalledTimes(1);
    const [activity] = (await store.getClientFull(USER)).activities;
    expect(activity.trace.model).toEqual({ fast: 'f', smart: 's' });
    vi.restoreAllMocks();
  });
});

describe('shutdownWorker', () => {
  it('stops the scheduler and resolves only once its in-flight work is done', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let release;
    const stop = vi.fn(() => new Promise((r) => (release = r)));
    setScheduler({ stop });

    let done = false;
    const shutdown = shutdownWorker('SIGTERM').then(() => (done = true));
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(done).toBe(false);

    release();
    await shutdown;
    expect(done).toBe(true);
    setScheduler(undefined);
    vi.restoreAllMocks();
  });
});
