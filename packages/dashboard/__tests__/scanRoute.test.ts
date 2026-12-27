import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUserId: vi.fn(),
  runScanBatch: vi.fn(),
  built: { store: {}, cabinet: {}, ai: {}, config: {} },
}));

vi.mock('@/lib/session', () => ({ getUserId: mocks.getUserId }));
vi.mock('@/lib/services', () => ({ services: { getServices: () => mocks.built } }));
vi.mock('gmail-worker/lib/scanBatch.js', () => ({ runScanBatch: mocks.runScanBatch }));

import { POST, maxDuration } from '../src/app/api/scan/route';

describe('POST /api/scan', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('refuses a signed-out caller without touching the mailbox', async () => {
    mocks.getUserId.mockResolvedValue(null);
    const res = await POST();
    expect(res.status).toBe(401);
    expect(mocks.runScanBatch).not.toHaveBeenCalled();
  });

  it('runs one batch for the account in the session cookie and returns only the summary', async () => {
    mocks.getUserId.mockResolvedValue('me@example.com');
    mocks.runScanBatch.mockResolvedValue({
      userId: 'me@example.com',
      status: 'synced',
      processed: 10,
      drafted: 2,
      questions: 1,
      failed: 0,
      deferred: 4,
      done: false,
      allowanceExhausted: false,
      candidates: 14,
    });

    const res = await POST();

    expect(mocks.runScanBatch).toHaveBeenCalledWith('me@example.com', mocks.built);
    expect(await res.json()).toEqual({ status: 'synced', processed: 10, drafted: 2, questions: 1, failed: 0, deferred: 4, done: false, allowanceExhausted: false, rateLimited: false });
  });

  it('answers 500 with a plain reason when the batch throws', async () => {
    mocks.getUserId.mockResolvedValue('me@example.com');
    mocks.runScanBatch.mockRejectedValue(new Error('db down: secret details'));
    const res = await POST();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret details');
  });

  it('refuses in demo mode before reading the session or touching the mailbox', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    try {
      const res = await POST();
      expect(res.status).toBe(403);
      expect(mocks.getUserId).not.toHaveBeenCalled();
      expect(mocks.runScanBatch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('stays inside the Vercel Hobby limit of 300 s', () => {
    expect(maxDuration).toBeLessThanOrEqual(300);
  });
});
