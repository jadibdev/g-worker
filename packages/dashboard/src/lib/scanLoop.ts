import type { ScanBatchResult } from '../data/types';

export interface ScanTotals {
  /** Emails handled so far. */
  processed: number;
  /** How many of them got a draft, and how many a question. */
  drafted: number;
  questions: number;
  failed: number;
  /** Calls made. */
  calls: number;
}

export type ScanStop = 'done' | 'allowance' | 'busy' | 'skipped' | 'error' | 'no-progress' | 'rate-limited' | 'call-limit';

/** A safety net: 10 emails per call, so this is far more than any inbox view needs. */
const MAX_CALLS = 30;
/** Gmail counts its limit per minute; a little over one lets it clear. */
export const RATE_LIMIT_PAUSE_MS = 65_000;
/** Give up after this many pauses in a row with nothing read in between. */
const MAX_PAUSES = 3;

/**
 * Calls Scan & draft until the inbox is done or the allowance is used up,
 * reporting progress after each call. It also stops when a call makes no
 * progress (every email in it failed), so a bad email can't loop forever. When
 * Gmail's rate limit stops a call, it waits (`pause`) and carries on.
 */
export async function runScanLoop(
  scanOnce: () => Promise<ScanBatchResult>,
  onProgress: (totals: ScanTotals) => void = () => {},
  maxCalls = MAX_CALLS,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_PAUSE_MS)),
): Promise<{ totals: ScanTotals; stoppedBecause: ScanStop; reason?: string }> {
  const totals: ScanTotals = { processed: 0, drafted: 0, questions: 0, failed: 0, calls: 0 };
  let pauses = 0;
  while (totals.calls < maxCalls) {
    const result = await scanOnce();
    totals.calls++;
    totals.processed += result.processed;
    totals.drafted += result.drafted ?? 0;
    totals.questions += result.questions ?? 0;
    totals.failed += result.failed;
    onProgress({ ...totals });

    if (result.status === 'busy') return { totals, stoppedBecause: 'busy' };
    if (result.status === 'skipped') return { totals, stoppedBecause: 'skipped', reason: result.reason };
    if (result.status === 'error') return { totals, stoppedBecause: 'error', reason: result.reason };
    if (result.allowanceExhausted) return { totals, stoppedBecause: 'allowance' };
    if (result.rateLimited) {
      pauses = result.processed > 0 ? 1 : pauses + 1;
      if (pauses > MAX_PAUSES) return { totals, stoppedBecause: 'rate-limited' };
      await pause();
      continue;
    }
    if (result.done) return { totals, stoppedBecause: 'done' };
    if (result.status === 'onboarded') continue; // no email yet, by design
    if (result.processed === 0) return { totals, stoppedBecause: 'no-progress' };
  }
  return { totals, stoppedBecause: 'call-limit' };
}
