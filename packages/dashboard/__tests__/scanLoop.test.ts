import { describe, expect, it, vi } from 'vitest';
import { runScanLoop } from '../src/lib/scanLoop';
import type { ScanBatchResult } from '../src/data/types';

const batch = (over: Partial<ScanBatchResult>): ScanBatchResult => ({
  status: 'synced',
  processed: 10,
  failed: 0,
  deferred: 0,
  done: false,
  allowanceExhausted: false,
  ...over,
});
const sequence = (...results: ScanBatchResult[]) => {
  const queue = [...results];
  return vi.fn(async () => queue.shift() ?? batch({ done: true, processed: 0 }));
};

describe('runScanLoop', () => {
  it('calls again until the inbox is done, reporting progress after each call', async () => {
    const scan = sequence(batch({ deferred: 20, drafted: 2, questions: 1 }), batch({ deferred: 5, drafted: 1 }), batch({ processed: 4, done: true }));
    const seen: number[] = [];

    const out = await runScanLoop(scan, (t) => seen.push(t.processed));

    expect(out).toEqual({ totals: { processed: 24, drafted: 3, questions: 1, failed: 0, calls: 3 }, stoppedBecause: 'done' });
    expect(seen).toEqual([10, 20, 24]);
  });

  it('carries on after the onboarding call, which scans no email', async () => {
    const scan = sequence(batch({ status: 'onboarded', processed: 0 }), batch({ processed: 3, done: true }));

    const out = await runScanLoop(scan);

    expect(out).toEqual({ totals: { processed: 3, drafted: 0, questions: 0, failed: 0, calls: 2 }, stoppedBecause: 'done' });
  });

  it('stops when the allowance is used up', async () => {
    const scan = sequence(batch({ processed: 5, allowanceExhausted: true, done: true }), batch({}));
    expect((await runScanLoop(scan)).stoppedBecause).toBe('allowance');
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('stops without retrying when another call holds the account (a double click)', async () => {
    const scan = sequence(batch({ status: 'busy', processed: 0, done: true }));
    expect((await runScanLoop(scan)).stoppedBecause).toBe('busy');
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('stops when a call makes no progress, so a failing email cannot loop forever', async () => {
    const scan = sequence(batch({ processed: 0, failed: 2 }));
    expect(await runScanLoop(scan)).toMatchObject({ stoppedBecause: 'no-progress', totals: { failed: 2, calls: 1 } });
  });

  it('carries the reason when the account was skipped or the call failed', async () => {
    expect(await runScanLoop(sequence(batch({ status: 'skipped', processed: 0, reason: 'worker switched off' })))).toMatchObject({
      stoppedBecause: 'skipped',
      reason: 'worker switched off',
    });
    expect((await runScanLoop(sequence(batch({ status: 'error', processed: 0 })))).stoppedBecause).toBe('error');
  });

  it('waits and carries on when Gmail limits how fast it can be read', async () => {
    const pause = vi.fn(async () => {});
    const scan = sequence(
      batch({ status: 'onboarded', processed: 0 }),
      batch({ processed: 9, deferred: 41, rateLimited: true }),
      batch({ processed: 4, done: true }),
    );

    const out = await runScanLoop(scan, undefined, undefined, pause);

    expect(out).toMatchObject({ totals: { processed: 13, failed: 0 }, stoppedBecause: 'done' });
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('stops waiting when the limit never clears', async () => {
    const pause = vi.fn(async () => {});
    const scan = vi.fn(async () => batch({ processed: 0, rateLimited: true }));

    expect((await runScanLoop(scan, undefined, undefined, pause)).stoppedBecause).toBe('rate-limited');
    expect(pause).toHaveBeenCalledTimes(3);
  });

  it('gives up after maxCalls', async () => {
    const scan = vi.fn(async () => batch({ deferred: 99 }));
    expect((await runScanLoop(scan, undefined, 3)).stoppedBecause).toBe('call-limit');
    expect(scan).toHaveBeenCalledTimes(3);
  });
});
