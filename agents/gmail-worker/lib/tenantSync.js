/**
 * One sync pass for one tenant (spec §6.2): claim the tenant lease, list new
 * messages since the stored `historyId` (or scan the unread inbox when there is
 * none or it expired), run `processEmail` on each, then reconcile drafts.
 *
 * Both the poll loop and the optional Pub/Sub webhook call this.
 *
 * ## Failure isolation and when `historyId` advances
 *
 * Each message runs in its own try/catch, so one failure never stops the rest.
 * The stored `historyId` moves forward only when every candidate message in the
 * pass is *settled*: processed, skipped by a gate or a label filter, already
 * handled (lock not acquired), or gone from Gmail. If any message failed, or the
 * pass stopped early (time budget or shutdown), `historyId` stays where it was
 * and the next pass lists the same range again:
 *
 * - Settled messages cost nothing on the rerun: completed ones are skipped from
 *   `processedMessageIds` before any Gmail call, and the rest fail to take the
 *   message lock.
 * - A failed message is retried, because `processEmail` left its lease `failed`
 *   (reclaimable). That can't loop forever: the lock allows 3 retries
 *   (old spec §5.4), after which `acquireMessageLock` reports "not acquired",
 *   the message counts as settled, and `historyId` advances past it.
 * - An error before the lock is taken (database down, Gmail 5xx on
 *   `messages.get`) keeps `historyId` too. That's deliberate: nothing about the
 *   message has been decided yet, and the pass is retried every interval.
 */

import { GmailUtils } from '@g-worker/adk';

/** The spec's tenant lease. A pass stops starting new messages well before it runs out. */
export const TENANT_LEASE_SECONDS = 90;
/** Stop starting new messages after this long, leaving the in-flight one time to finish inside the lease. */
export const MESSAGE_BUDGET_MS = 60_000;
/** Release the lease early only while it's surely still ours. */
const RELEASE_MARGIN_MS = 10_000;
/** Unread messages to consider in an inbox scan (no usable historyId). */
export const INBOX_SCAN_LIMIT = 25;

export function isNotFound(err) {
  return err?.code === 404 || err?.status === 404 || err?.response?.status === 404;
}

/** All message ids added since `startHistoryId`, oldest first, following every page. */
async function listHistory(gmail, startHistoryId) {
  const ids = [];
  const seen = new Set();
  let pageToken;
  let historyId;
  do {
    const res = await gmail.users.history.list({
      userId: 'me',
      startHistoryId,
      historyTypes: ['messageAdded'],
      labelId: 'INBOX',
      pageToken,
    });
    for (const h of res.data.history || []) {
      for (const added of h.messagesAdded || []) {
        const id = added.message?.id;
        if (id && !seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
    }
    historyId = res.data.historyId;
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return { ids, historyId };
}

/**
 * Inbox scan for a tenant with no usable historyId. The profile's historyId is
 * read *before* listing, so anything that arrives during the scan is still
 * after the stored point and comes back through history next time.
 */
async function scanUnreadInbox(gmail, limit) {
  const profile = await gmail.users.getProfile({ userId: 'me' });
  const res = await gmail.users.messages.list({
    userId: 'me',
    q: 'is:unread label:INBOX -label:SENT -label:DRAFT',
    maxResults: limit,
  });
  // messages.list is newest first; return oldest first like history.
  const ids = (res.data.messages || []).map((m) => m.id).reverse();
  return { ids, historyId: profile.data.historyId };
}

/**
 * The "Scan & draft" listing: inbox and sent mail from the last 14 days, read or
 * unread, without Promotions and Social. Sent mail is listed only so the user's
 * own reply wins its thread: a thread whose newest message is the user's is
 * skipped whole (no triage, no slot, no draft) by the sent-mail check. Excluding categories (rather than requiring
 * `category:primary`) works whether the account's inbox tabs are on or off.
 */
export const RECENT_SCAN_QUERY = '{in:inbox in:sent} newer_than:14d -category:promotions -category:social';
const SENT_QUERY = 'in:sent newer_than:14d';
const RECENT_SCAN_PAGE_SIZE = 100;
/** Most list pages one call reads, however many messages are already processed. */
const RECENT_SCAN_MAX_PAGES = 10;
/** The first scan shows what G-worker does with the newest mail; it doesn't work through the backlog. */
export const FIRST_SCAN_AI_CHECKS = 25;
/** Looked at again before the last scan's start, for mail that reached Gmail's search late. */
const RESCAN_OVERLAP_SECONDS = 600;

/**
 * Mail since the last finished scan (`since`), or for a first scan the newest
 * page of it. Newest first, skipping messages already processed, so the scan
 * doesn't depend on the UNREAD flag to move on. It stores no `historyId`, so it
 * never interferes with the background sync's position.
 *
 * `complete`: the list reaches back to `since`, so the scan may move it forward.
 */
async function scanRecent(gmail, processed, since) {
  const after = since ? ` after:${Math.floor(new Date(since).getTime() / 1000) - RESCAN_OVERLAP_SECONDS}` : '';
  const list = (q, maxResults, pageToken) => gmail.users.messages.list({ userId: 'me', q: q + after, maxResults, pageToken });
  const sent = new Set(((await list(SENT_QUERY, 500)).data.messages || []).map((m) => m.id));

  const ids = [];
  const threads = new Set();
  let pageToken;
  for (let page = 0; page < (since ? RECENT_SCAN_MAX_PAGES : 1); page++) {
    const res = await list(RECENT_SCAN_QUERY, RECENT_SCAN_PAGE_SIZE, pageToken);
    for (const m of res.data.messages || []) {
      // Only the newest listed message of a thread (processed or not): an older one
      // must not get its own draft once the newest has been handled.
      if (threads.has(m.threadId)) continue;
      threads.add(m.threadId);
      if (!processed.has(m.id) && !sent.has(m.id)) ids.push(m.id);
    }
    pageToken = res.data.nextPageToken;
    if (!pageToken) break;
  }
  // Newest first from Gmail; return oldest first like the other listings.
  return { ids: ids.reverse(), historyId: undefined, complete: !since || !pageToken };
}

/**
 * @param {string} userId
 * @param {object} deps
 * @param {import('@g-worker/adk/services').Store} deps.store
 * @param {(client: object) => object} deps.gmailFor           Gmail API client for a tenant
 * @param {(email: object, client: object, deps: object) => Promise<unknown>} deps.processEmail
 * @param {(gmail, store, userId, client) => Promise<void>} deps.reconcileDrafts
 * @param {(client: object) => { ok: boolean, reason?: string }} deps.checkClient  per-tenant gate (the worker toggle)
 * @param {(gmail: object) => object} [deps.messageDeps]     extra deps passed to processEmail
 * @param {{ batchSize?: number }} [deps.recentScan]  list inbox mail since the last finished scan, at most 14 days back (newest first, not yet processed), instead of following history, and handle at most `batchSize` emails
 * @param {boolean} [deps.enforceAllowance]  hosted: stop once the account's email allowance is used
 * @param {() => boolean} [deps.shouldStop]                   true once shutdown has begun
 * @param {(client: object, gmail: object) => void} [deps.onClientLoaded]  e.g. stuck-scan recovery
 * @param {() => number} [deps.now]
 * @param {Pick<Console, 'log' | 'warn' | 'error'>} [deps.log]
 */
export async function syncTenant(userId, deps) {
  const { store, now = Date.now, log = console } = deps;
  const leaseSeconds = deps.leaseSeconds ?? TENANT_LEASE_SECONDS;
  const started = now();

  if (!(await store.claimTenantSync(userId, leaseSeconds))) {
    return { userId, status: 'busy' };
  }

  try {
    return await syncClaimedTenant(userId, deps, started);
  } finally {
    if (now() - started < leaseSeconds * 1000 - RELEASE_MARGIN_MS) {
      await store.releaseTenantSync(userId).catch((err) => log.warn(`[Sync] Could not release the lease for ${userId}: ${err.message}`));
    }
    // Otherwise the lease may have expired and been claimed by another worker:
    // leave it to run out.
  }
}

async function syncClaimedTenant(userId, deps, started) {
  const {
    store,
    gmailFor,
    processEmail,
    reconcileDrafts,
    checkClient,
    messageDeps = () => ({}),
    shouldStop = () => false,
    onClientLoaded,
    enforceAllowance = false,
    recentScan,
    now = Date.now,
    log = console,
  } = deps;
  const budgetMs = deps.budgetMs ?? MESSAGE_BUDGET_MS;
  const inboxScanLimit = deps.inboxScanLimit ?? INBOX_SCAN_LIMIT;

  const client = await store.getClientFull(userId);
  if (!client) return { userId, status: 'skipped', reason: 'client not found' };
  const gate = checkClient(client);
  if (!gate.ok) return { userId, status: 'skipped', reason: gate.reason };
  if (!client.refreshToken) return { userId, status: 'skipped', reason: 'no refresh token' };

  await store.updateHeartbeat(userId);
  const gmail = gmailFor(client);
  const reconcileQuietly = async () => {
    try {
      await reconcileDrafts(gmail, store, userId, client);
    } catch (err) {
      log.error(`[Sync] Draft reconciliation failed for ${userId}: ${err.message}`);
    }
  };
  onClientLoaded?.(client, gmail);

  const alreadyProcessed = new Set(client.processedMessageIds || []);
  let listing = null;
  let mode = 'history';
  if (recentScan) {
    mode = 'recent';
    listing = await scanRecent(gmail, alreadyProcessed, client.scannedThrough);
  } else if (client.historyId) {
    try {
      listing = await listHistory(gmail, client.historyId);
    } catch (err) {
      if (!isNotFound(err)) throw err;
      log.log(`[Sync] historyId ${client.historyId} expired for ${userId}; scanning the inbox instead.`);
    }
  }
  if (!listing) {
    mode = 'inbox';
    listing = await scanUnreadInbox(gmail, inboxScanLimit);
  }

  // Newest first: when a thread has several new messages, the latest one gets
  // the draft and the older ones in that thread are skipped this pass.
  const ids = [...listing.ids].reverse();
  const batchSize = recentScan?.batchSize ?? Infinity;
  const threadsHandled = new Set();
  const counts = { processed: 0, drafted: 0, questions: 0, skipped: 0, failed: 0, deferred: 0 };
  // Counted for the hosted trial only, so the day's count carries the first scan over its several calls.
  const maxAiChecks = recentScan && enforceAllowance && !client.scannedThrough ? FIRST_SCAN_AI_CHECKS : Infinity;
  let aiChecks = client.triageDay === new Date(started).toISOString().slice(0, 10) ? (client.emailsTriaged ?? 0) : 0;
  let settled = true;
  let allowanceExhausted = false;
  let rateLimited = false;
  // Gmail's per-minute limit: every further call would fail too, so leave the rest for a later pass.
  const stopAtRateLimit = (i) => {
    counts.deferred = ids.length - i;
    settled = false;
    rateLimited = true;
    log.warn(`[Sync] Gmail rate limit reached for ${userId}; ${counts.deferred} message(s) left for later.`);
  };

  for (let i = 0; i < ids.length; i++) {
    if (aiChecks >= maxAiChecks) break; // the rest is older mail, left alone
    const id = ids[i];
    if (shouldStop() || now() - started > budgetMs) {
      counts.deferred = ids.length - i;
      settled = false;
      break;
    }
    if (alreadyProcessed.has(id)) {
      counts.skipped++;
      continue;
    }

    let emailData;
    try {
      emailData = (await gmail.users.messages.get({ userId: 'me', id, format: 'full' })).data;
    } catch (err) {
      if (GmailUtils.isRateLimited(err)) {
        stopAtRateLimit(i);
        break;
      }
      if (isNotFound(err)) {
        counts.skipped++; // deleted since it arrived
      } else {
        counts.failed++;
        settled = false;
        log.error(`[Sync] Could not fetch message ${id} for ${userId}: ${err.message}`);
      }
      continue;
    }

    const labels = emailData.labelIds || [];
    if (labels.includes('DRAFT') || labels.includes('SENT') || !labels.includes('INBOX') || threadsHandled.has(emailData.threadId)) {
      counts.skipped++;
      continue;
    }

    try {
      const outcome = await processEmail(emailData, client, { ...messageDeps(gmail), gmail, store, enforceAllowance });
      if (outcome?.status === 'allowance_exhausted') {
        // The rest stay unprocessed (and historyId stays put) until the allowance is raised.
        counts.deferred = ids.length - i;
        settled = false;
        allowanceExhausted = true;
        break;
      }
      if (outcome?.status === 'not_acquired') {
        counts.skipped++; // not leasable (leased elsewhere, or out of retries): not progress, not a scanned email
        continue;
      }
      counts.processed++;
      if (outcome?.action === 'draft') counts.drafted++;
      if (outcome?.action === 'amber') counts.questions++;
      if (outcome?.trace) aiChecks++; // a trace exists once triage ran
      threadsHandled.add(emailData.threadId);
    } catch (err) {
      if (GmailUtils.isRateLimited(err)) {
        stopAtRateLimit(i); // its lease is marked failed, so a later pass retries it
        break;
      }
      // Isolated: the lease is marked failed (reclaimable) and the pass moves on.
      counts.failed++;
      settled = false;
      log.error(`[Sync] Message ${id} failed for ${userId}; it will be retried: ${err?.message || err}`);
    }

    // A button call handles one small batch; the page calls again for the rest.
    if (counts.processed + counts.failed >= batchSize && i + 1 < ids.length) {
      counts.deferred = ids.length - i - 1;
      settled = false;
      break;
    }
  }

  let historyAdvanced = false;
  if (settled && listing.historyId && String(listing.historyId) !== String(client.historyId ?? '')) {
    await store.updateWatchStatus(userId, listing.historyId, undefined);
    historyAdvanced = true;
  }

  // The start of this call, not its end: mail that arrived meanwhile belongs to the next scan.
  if (recentScan && settled && listing.complete) await store.saveClient(userId, { scannedThrough: new Date(started).toISOString() });

  if (!rateLimited) await reconcileQuietly();

  return { userId, status: 'synced', mode, candidates: ids.length, ...counts, historyAdvanced, allowanceExhausted, rateLimited };
}
