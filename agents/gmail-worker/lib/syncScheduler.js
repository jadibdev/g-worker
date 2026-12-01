/**
 * The worker's internal scheduler (spec §6.2): a non-overlapping poll loop over
 * every active tenant, an on-demand trigger for one tenant (the Pub/Sub
 * webhook), and an optional periodic job (Gmail watch renewal in push mode).
 *
 * `stop()` is the graceful-shutdown hook: no new tenant is claimed and no new
 * message is started, and it resolves once the in-flight message has finished.
 */

/**
 * @param {object} opts
 * @param {() => Promise<Array<{ id: string }>>} opts.listTenants
 * @param {(userId: string, ctx: { shouldStop: () => boolean }) => Promise<object>} opts.syncTenant
 * @param {number} opts.intervalMs
 * @param {Array<{ name: string, intervalMs: number, run: () => Promise<unknown> }>} [opts.periodicJobs]
 * @param {Pick<Console, 'log' | 'warn' | 'error'>} [opts.log]
 */
export function createSyncScheduler({ listTenants, syncTenant, intervalMs, periodicJobs = [], log = console }) {
  let stopping = false;
  let started = false;
  let pollTimer = null;
  const jobTimers = [];
  /** In-flight work, so stop() can wait for it. */
  const inFlight = new Set();
  let tickPromise = null;

  const shouldStop = () => stopping;

  function track(promise) {
    inFlight.add(promise);
    promise.finally(() => inFlight.delete(promise)).catch(() => {});
    return promise;
  }

  async function syncOne(userId) {
    try {
      const result = await syncTenant(userId, { shouldStop });
      if (result?.status === 'synced' && (result.processed || result.failed || result.deferred)) {
        log.log(`[Sync] ${userId}: ${JSON.stringify(result)}`);
      }
      return result;
    } catch (err) {
      log.error(`[Sync] Sync failed for ${userId}: ${err?.message || err}`);
      return { userId, status: 'error', error: err?.message || String(err) };
    }
  }

  /** One pass over every active tenant. Concurrent calls share the running pass. */
  function tick() {
    if (stopping) return Promise.resolve([]);
    if (tickPromise) return tickPromise;
    tickPromise = track(
      (async () => {
        const results = [];
        let tenants = [];
        try {
          tenants = await listTenants();
        } catch (err) {
          log.error(`[Sync] Could not list tenants: ${err.message}`);
          return results;
        }
        for (const tenant of tenants) {
          if (stopping) break;
          results.push(await syncOne(tenant.id));
        }
        return results;
      })(),
    ).finally(() => {
      tickPromise = null;
    });
    return tickPromise;
  }

  function schedulePoll() {
    if (stopping) return;
    pollTimer = setTimeout(async () => {
      await tick();
      schedulePoll();
    }, intervalMs);
  }

  async function runJob(job) {
    if (stopping) return;
    try {
      await track(Promise.resolve().then(job.run));
    } catch (err) {
      log.error(`[Scheduler] ${job.name} failed: ${err?.message || err}`);
    }
  }

  return {
    /** Runs the first pass and the periodic jobs now, then every interval. */
    start() {
      if (started) return;
      started = true;
      for (const job of periodicJobs) {
        runJob(job);
        jobTimers.push(setInterval(() => runJob(job), job.intervalMs));
      }
      tick().then(schedulePoll);
    },

    tick,

    /** Syncs one tenant now (webhook). The tenant lease keeps it from overlapping a poll pass. */
    trigger(userId) {
      if (stopping) return Promise.resolve({ userId, status: 'stopping' });
      return track(syncOne(userId));
    },

    isStopping: shouldStop,

    /** Stops claiming tenants and starting messages; resolves when in-flight work is done. */
    async stop() {
      stopping = true;
      clearTimeout(pollTimer);
      for (const timer of jobTimers) clearInterval(timer);
      while (inFlight.size > 0) {
        await Promise.allSettled([...inFlight]);
      }
    },
  };
}
