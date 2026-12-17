import type { ScanBatchResult } from '../data/types';

export interface ScanTotals {
  /** Emails handled so far. */
  processed: number;
  failed: number;
  /** Calls made. */
  calls: number;
}

export type ScanStop = 'done' | 'allowance' | 'busy' | 'skipped' | 'error' | 'no-progress' | 'call-limit';

/** A safety net: 10 emails per call, so this is far more than any inbox view needs. */
const MAX_CALLS = 30;

/**
 * Calls Scan & draft until the inbox is done or the allowance is used up,
 * reporting progress after each call. It also stops when a call makes no
 * progress (every email in it failed), so a bad email can't loop forever.
 */
export async function runScanLoop(
  scanOnce: () => Promise<ScanBatchResult>,
  onProgress: (totals: ScanTotals) => void = () => {},
  maxCalls = MAX_CALLS,
): Promise<{ totals: ScanTotals; stoppedBecause: ScanStop; reason?: string }> {
  const totals: ScanTotals = { processed: 0, failed: 0, calls: 0 };
  while (totals.calls < maxCalls) {
    const result = await scanOnce();
    totals.calls++;
    totals.processed += result.processed;
    totals.failed += result.failed;
    onProgress({ ...totals });

    if (result.status === 'busy') return { totals, stoppedBecause: 'busy' };
    if (result.status === 'skipped') return { totals, stoppedBecause: 'skipped', reason: result.reason };
    if (result.status === 'error') return { totals, stoppedBecause: 'error', reason: result.reason };
    if (result.allowanceExhausted) return { totals, stoppedBecause: 'allowance' };
    if (result.done) return { totals, stoppedBecause: 'done' };
    if (result.status === 'onboarded') continue; // no email yet, by design
    if (result.processed === 0) return { totals, stoppedBecause: 'no-progress' };
  }
  return { totals, stoppedBecause: 'call-limit' };
}
