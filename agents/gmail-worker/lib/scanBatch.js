/**
 * One "Scan & draft" call for one account (the dashboard button): the same
 * per-account sync the worker runs (`syncTenant`), listing the inbox mail since
 * the last finished scan (newest first, not yet processed) and handling a small
 * batch of it, so a single call stays well inside a serverless function's time limit. The page calls again until
 * `done` or the allowance is used up.
 *
 * It takes the dashboard's own services instead of the worker's, so no second
 * config or database pool is built.
 *
 * Where no worker runs (`config.onboardOnDemand`), an account without business
 * context spends its first call on the onboarding scan instead. The tenant lease (a second click while a
 * call runs gets `busy`) and the per-message leases (ADR 0002) are what keep a
 * double click from drafting the same email twice.
 */
import { GmailUtils, GoogleOAuthClient, InboxScanner } from '@g-worker/adk';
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
 * @param {{ store: object, cabinet: object, ai: object, config: { google: object, onboardOnDemand?: boolean, allowance?: { enforce?: boolean }, ai: { models: object } } }} services
 * @param {{ gmailFor?: (client: object) => object, batchSize?: number, budgetMs?: number, leaseSeconds?: number, log?: Pick<Console, 'log' | 'warn' | 'error'> }} [options]
 * @returns {Promise<{ userId: string, status: string, reason?: string, mode?: string, candidates?: number, processed?: number, drafted?: number, questions?: number, skipped?: number, failed?: number, deferred?: number, allowanceExhausted?: boolean, rateLimited?: boolean, done: boolean }>}
 *   the `syncTenant` result, plus `done`: nothing is left for another call to do.
 *   `rateLimited`: Gmail's per-minute limit stopped it; call again in a minute
 */
export async function runScanBatch(userId, services, options = {}) {
  try {
    return await scanOnce(userId, services, options);
  } catch (err) {
    if (!GmailUtils.isRateLimited(err)) throw err;
    (options.log ?? console).warn(`[Scan] Gmail rate limit reached for ${userId} before any email was read.`);
    return { userId, status: 'synced', processed: 0, failed: 0, deferred: 0, rateLimited: true, done: false };
  }
}

async function scanOnce(userId, services, options) {
  const { store, cabinet, ai, config } = services;
  const gmailFor = options.gmailFor ?? ((client) => {
    const auth = new GoogleOAuthClient(config.google);
    auth.setRefreshToken(client.refreshToken);
    return gmail({ version: 'v1', auth: auth.getClient() });
  });
  if (config.onboardOnDemand) {
    const onboarding = await onboard(userId, services, gmailFor, options.leaseSeconds ?? SCAN_LEASE_SECONDS);
    if (onboarding) return onboarding;
  }
  const result = await syncTenant(userId, {
    store,
    gmailFor,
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

/**
 * The onboarding scan the worker would have run, as a call of its own so it
 * never eats into an email batch's time. `null` when there is nothing to do. A
 * failed scan throws and is tried again by the next call; the inference itself
 * stays once per account (`claimOnboardingInference`).
 */
async function onboard(userId, { store, ai, config }, gmailFor, leaseSeconds) {
  const client = await store.getClientFull(userId);
  if (!client?.refreshToken || !checkClient(client).ok) return null; // the sync reports why
  if (client.businessContext || client.scanStatus === 'complete') return null;

  if (!(await store.claimTenantSync(userId, leaseSeconds))) return { userId, status: 'busy', done: true };
  try {
    await new InboxScanner(null, ai, store, userId, {
      gmail: gmailFor(client),
      enforceAllowance: Boolean(config.allowance?.enforce),
    }).runFullScan();
  } finally {
    await store.releaseTenantSync(userId);
  }
  return { userId, status: 'onboarded', processed: 0, failed: 0, deferred: 0, done: false };
}

/** Another call has nothing to do: the list is used up, or the allowance is. A failure keeps it false so the page can retry. */
function isDone(result) {
  if (result.status !== 'synced') return true; // busy, skipped: the caller shows why
  if (result.allowanceExhausted) return true;
  if (result.rateLimited) return false;
  return result.deferred === 0 && result.failed === 0;
}
