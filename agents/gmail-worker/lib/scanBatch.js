/**
 * One "Scan & draft" call for one account (the dashboard button): the same
 * per-account sync the worker runs (`syncTenant`), listing recent inbox mail
 * (the last 14 days, newest first, not yet processed) and handling a small
 * batch of it, so a single call stays well inside a serverless function's time limit. The page calls again until
 * `done` or the allowance is used up.
 *
 * It takes the dashboard's own services instead of the worker's, so no second
 * config or database pool is built. The tenant lease (a second click while a
 * call runs gets `busy`) and the per-message leases (ADR 0002) are what keep a
 * double click from drafting the same email twice.
 */
import { GoogleOAuthClient } from '@g-worker/adk';
import { gmail } from '@googleapis/gmail';
import { checkClient, processEmail, reconcileDrafts } from '../index.js';
import { syncTenant } from './tenantSync.js';

/** Emails per call. Each one is several model calls, so keep this small. */
export const SCAN_BATCH_SIZE = 10;
/** Stop starting new emails after this long (Vercel Hobby allows 300 s per call). */
export const SCAN_BUDGET_MS = 150_000;
/** Longer than the budget plus one in-flight email, so a second click can't start mid-call. */
export const SCAN_LEASE_SECONDS = 270;

/**
 * @param {string} userId
 * @param {{ store: object, cabinet: object, ai: object, config: { google: object, allowance?: { enforce?: boolean }, ai: { models: object } } }} services
 * @param {{ gmailFor?: (client: object) => object, batchSize?: number, budgetMs?: number, leaseSeconds?: number, log?: Pick<Console, 'log' | 'warn' | 'error'> }} [options]
 * @returns {Promise<{ userId: string, status: string, reason?: string, mode?: string, candidates?: number, processed?: number, skipped?: number, failed?: number, deferred?: number, allowanceExhausted?: boolean, done: boolean }>}
 *   the `syncTenant` result, plus `done`: nothing is left for another call to do
 */
export async function runScanBatch(userId, services, options = {}) {
  const { store, cabinet, ai, config } = services;
  const result = await syncTenant(userId, {
    store,
    gmailFor: options.gmailFor ?? ((client) => {
      const auth = new GoogleOAuthClient(config.google);
      auth.setRefreshToken(client.refreshToken);
      return gmail({ version: 'v1', auth: auth.getClient() });
    }),
    processEmail,
    reconcileDrafts,
    checkClient,
    messageDeps: () => ({ cabinet, gemini: ai, models: config.ai.models }),
    enforceAllowance: Boolean(config.allowance?.enforce),
    recentScan: { batchSize: options.batchSize ?? SCAN_BATCH_SIZE },
    budgetMs: options.budgetMs ?? SCAN_BUDGET_MS,
    leaseSeconds: options.leaseSeconds ?? SCAN_LEASE_SECONDS,
    ...(options.log ? { log: options.log } : {}),
  });
  return { ...result, done: isDone(result) };
}

/** Another call has nothing to do: the list is used up, or the allowance is. A failure keeps it false so the page can retry. */
function isDone(result) {
  if (result.status !== 'synced') return true; // busy, skipped: the caller shows why
  if (result.allowanceExhausted) return true;
  return result.deferred === 0 && result.failed === 0;
}
