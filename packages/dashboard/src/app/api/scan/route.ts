import { NextResponse } from 'next/server';
import { runScanBatch } from 'gmail-worker/lib/scanBatch.js';
import { services } from '@/lib/services';
import { getUserId } from '@/lib/session';
import { isDemoMode } from '@/lib/demoMode';
import { demoModeRefusal } from '@/lib/demoModeRoute';

export const dynamic = 'force-dynamic';
/**
 * Vercel Hobby allows up to 300 s per function call (with Fluid Compute, the
 * default; https://vercel.com/docs/functions/limitations, read 2026-12-15).
 * One batch stops starting emails after 150 s (`SCAN_BUDGET_MS`) so the one in
 * flight can finish inside this.
 */
export const maxDuration = 300;

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * POST /api/scan: one batch of Scan & draft for the signed-in account. The page
 * calls it again until `done`. The account comes from the session cookie only.
 */
export async function POST(): Promise<Response> {
  if (isDemoMode()) return demoModeRefusal('Scan & draft');
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE });

  try {
    const r = await runScanBatch(userId, services.getServices());
    return NextResponse.json(
      {
        status: r.status,
        processed: r.processed ?? 0,
        drafted: r.drafted ?? 0,
        questions: r.questions ?? 0,
        failed: r.failed ?? 0,
        deferred: r.deferred ?? 0,
        done: r.done,
        allowanceExhausted: Boolean(r.allowanceExhausted),
        rateLimited: Boolean(r.rateLimited),
        reason: r.reason,
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    console.error(`[Scan] Batch failed for ${userId}:`, err);
    return NextResponse.json(
      { status: 'error', processed: 0, failed: 0, deferred: 0, done: true, allowanceExhausted: false, reason: 'The scan failed.' },
      { status: 500, headers: NO_STORE },
    );
  }
}
