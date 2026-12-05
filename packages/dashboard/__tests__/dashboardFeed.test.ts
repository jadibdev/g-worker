import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardFeed, browserEnvironment } from '../src/data/dashboardFeed';
import type { DashboardView, FeedEnvironment } from '../src/data/dashboardFeed';
import { StaleAppError } from '../src/data/types';
import type { DashboardClient, DashboardDataSource } from '../src/data/types';
import { InMemoryDataSource } from './helpers/inMemoryDataSource';

const signedIn = (extra: Partial<DashboardClient> = {}): DashboardClient => ({
  hasRefreshToken: true,
  workerActive: true,
  ...extra,
});

/** A promise settled by the test, to control the order answers arrive in. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeEnvironment implements FeedEnvironment {
  active = true;
  listeners = new Set<() => void>();
  reload = vi.fn();
  isActive = () => this.active;
  subscribe = (onChange: () => void) => {
    this.listeners.add(onChange);
    return () => void this.listeners.delete(onChange);
  };
  set(active: boolean) {
    this.active = active;
    for (const listener of this.listeners) listener();
  }
}

/** A polled source whose reads are mocks; `changed()` is what a settled mutation does. */
function polledSource() {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach(l => l());
  const source = {
    polled: true,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    getClientMeta: vi.fn<DashboardDataSource['getClientMeta']>(async () => signedIn()),
    getClient: vi.fn<DashboardDataSource['getClient']>(async () => ({ ok: true, client: signedIn() })),
    getCabinetItems: vi.fn<DashboardDataSource['getCabinetItems']>(async () => []),
    setWorkerActive: vi.fn<DashboardDataSource['setWorkerActive']>(async () => changed()),
  };
  return { source, changed, listeners };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('DashboardFeed', () => {
  let env: FakeEnvironment;
  let fake: ReturnType<typeof polledSource>;
  let reads: ReturnType<typeof polledSource>['source']['getClientMeta'];
  let consoleError: ReturnType<typeof vi.spyOn>;

  const makeFeed = (view: DashboardView = 'settings') =>
    new DashboardFeed(fake.source as unknown as DashboardDataSource, view, env);

  beforeEach(() => {
    vi.useFakeTimers();
    env = new FakeEnvironment();
    fake = polledSource();
    reads = fake.source.getClientMeta;
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    consoleError.mockRestore();
  });

  it('loads on start, then every 20 s when idle', async () => {
    const feed = makeFeed();
    expect(feed.getState().isLoading).toBe(true);
    feed.start();
    await flush();
    expect(feed.getState()).toMatchObject({ isLoading: false, client: { hasRefreshToken: true } });
    expect(reads).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(19_999);
    expect(reads).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it.each(['queued', 'scanning'])('polls every 5 s while the scan is %s, then goes back to 20 s', async scanStatus => {
    reads.mockResolvedValueOnce(signedIn({ scanStatus })).mockResolvedValue(signedIn({ scanStatus: 'complete' }));
    makeFeed().start();
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reads).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(reads).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads).toHaveBeenCalledTimes(3);
  });

  it('stops while hidden or offline and refreshes at once on return', async () => {
    makeFeed().start();
    await flush();
    env.set(false);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reads).toHaveBeenCalledTimes(1);

    env.set(true);
    await flush();
    expect(reads).toHaveBeenCalledTimes(2);
    env.set(true); // e.g. `online` right after `visibilitychange`
    await flush();
    expect(reads).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reads).toHaveBeenCalledTimes(3);
  });

  it('still does the first load in a hidden page, but does not poll', async () => {
    env.active = false;
    const feed = makeFeed();
    feed.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(feed.getState().isLoading).toBe(false);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('never overlaps reads: requests made meanwhile collapse into one', async () => {
    const first = deferred<DashboardClient | null>();
    reads.mockReturnValueOnce(first.promise);
    makeFeed().start();
    fake.changed();
    fake.changed();
    env.set(false);
    env.set(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads).toHaveBeenCalledTimes(1);

    first.resolve(signedIn());
    await flush();
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('drops an answer that a mutation made stale', async () => {
    const stale = deferred<DashboardClient | null>();
    reads.mockReturnValueOnce(stale.promise).mockResolvedValue(signedIn({ email: 'new@example.com' }));
    const feed = makeFeed();
    const seen: Array<string | undefined> = [];
    feed.subscribe(() => seen.push(feed.getState().client?.email));
    feed.start();
    fake.changed();
    stale.resolve(signedIn({ email: 'old@example.com' }));
    await flush();
    expect(seen).toEqual(['new@example.com']);
  });

  it('refreshes right after a mutation, and the next poll is a full interval later', async () => {
    makeFeed().start();
    await vi.advanceTimersByTimeAsync(15_000);
    fake.changed();
    await flush();
    expect(reads).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('cleans up fully on stop and ignores an answer that arrives later', async () => {
    const late = deferred<DashboardClient | null>();
    reads.mockReturnValueOnce(late.promise);
    const feed = makeFeed();
    const stop = feed.start();
    stop();
    late.resolve(signedIn({ email: 'late@example.com' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(feed.getState().client).toBeNull();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(env.listeners.size).toBe(0);
    expect(fake.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('survives stop and start (React StrictMode) without overlapping', async () => {
    const first = deferred<DashboardClient | null>();
    reads.mockReturnValueOnce(first.promise);
    const feed = makeFeed();
    feed.start()();
    feed.start();
    expect(reads).toHaveBeenCalledTimes(1);
    first.resolve(null);
    await flush();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(feed.getState().client).toMatchObject({ hasRefreshToken: true });
    expect(vi.getTimerCount()).toBe(1);
  });

  it('keeps the last client when the database is unreadable, as _dbError always did', async () => {
    const feed = makeFeed('home');
    fake.source.getClient
      .mockResolvedValueOnce({ ok: true, client: signedIn({ email: 'me@example.com' }) })
      .mockResolvedValue({ ok: false });
    fake.source.getCabinetItems.mockResolvedValueOnce([]).mockResolvedValue([{ id: 'f1', name: 'a.pdf' }]);
    feed.start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(feed.getState()).toMatchObject({ client: { email: 'me@example.com' }, cabinetItems: [{ id: 'f1' }] });
  });

  it('logs a failed read, keeps the data and keeps polling', async () => {
    const feed = makeFeed();
    feed.start();
    await flush();
    reads.mockRejectedValueOnce(new Error('boom'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(consoleError).toHaveBeenCalledOnce();
    expect(feed.getState()).toMatchObject({ updateAvailable: false, client: { hasRefreshToken: true } });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(reads).toHaveBeenCalledTimes(3);
  });

  it('offers the new version on StaleAppError, and keeps offering it', async () => {
    reads.mockRejectedValueOnce(new StaleAppError(new Error('fetch failed')));
    const feed = makeFeed();
    feed.start();
    await flush();
    expect(feed.getState()).toMatchObject({ isLoading: false, updateAvailable: true });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(feed.getState().updateAvailable).toBe(true);
    expect(consoleError).not.toHaveBeenCalled();
  });

  describe('worker toggle', () => {
    it('is optimistic, and a poll answered before it settles does not flip it back', async () => {
      const saving = deferred<void>();
      fake.source.setWorkerActive.mockImplementation(async () => {
        await saving.promise;
        fake.changed();
      });
      const feed = makeFeed();
      feed.start();
      await flush();
      void feed.toggleWorker(false);
      expect(feed.getState().workerActive).toBe(false);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(reads).toHaveBeenCalledTimes(2);
      expect(feed.getState().workerActive).toBe(false);

      reads.mockResolvedValue(signedIn({ workerActive: false }));
      saving.resolve();
      await flush();
      expect(feed.getState().workerActive).toBe(false);
      // Confirmed, so later data wins again.
      reads.mockResolvedValue(signedIn({ workerActive: true }));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(feed.getState().workerActive).toBe(true);
    });

    it('goes back to the stored value when saving fails', async () => {
      fake.source.setWorkerActive.mockImplementation(async () => {
        fake.changed();
        throw new Error('db down');
      });
      const feed = makeFeed();
      feed.start();
      await flush();
      await feed.toggleWorker(false);
      await flush();
      expect(feed.getState().workerActive).toBe(true);
      expect(consoleError).toHaveBeenCalledOnce();
      expect(env.reload).not.toHaveBeenCalled();
    });

    it('reloads the page when the app is stale', async () => {
      fake.source.setWorkerActive.mockRejectedValue(new StaleAppError(new Error('fetch failed')));
      await makeFeed().toggleWorker(false);
      expect(env.reload).toHaveBeenCalledOnce();
    });
  });

  it('drives a browser-only source: no polling, live changes, reset', async () => {
    const source = new InMemoryDataSource({
      client: signedIn(),
      activities: [{ id: 'amber_1', timestamp: '2026-12-01T00:00:00Z', type: 'context_needed', threadId: 't1' }],
      cabinet: [],
    });
    const feed = new DashboardFeed(source, 'home', env);
    feed.start();
    await flush();
    expect(vi.getTimerCount()).toBe(0);

    await source.submitContext('amber_1', 'We open at 9');
    await source.uploadToCabinet({ file: new File(['x'], 'rates.txt') });
    await flush();
    expect(feed.getState().client?.activities?.[0].draftBody).toBe('Reply using: We open at 9');
    expect(feed.getState().cabinetItems).toHaveLength(1);
    await feed.toggleWorker(false);
    await flush();
    expect(feed.getState().workerActive).toBe(false);

    await source.reset();
    await flush();
    expect(feed.getState()).toMatchObject({ workerActive: true, cabinetItems: [] });
    expect(feed.getState().client?.activities?.[0].type).toBe('context_needed');
  });
});

describe('browserEnvironment', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is active only when visible and online, and removes every listener', () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    const nav = { onLine: true };
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    vi.stubGlobal('navigator', nav);

    expect(browserEnvironment.isActive()).toBe(true);
    nav.onLine = false;
    expect(browserEnvironment.isActive()).toBe(false);
    nav.onLine = true;
    doc.visibilityState = 'hidden';
    expect(browserEnvironment.isActive()).toBe(false);

    const onChange = vi.fn();
    const off = browserEnvironment.subscribe(onChange);
    const fireAll = () => {
      doc.dispatchEvent(new Event('visibilitychange'));
      win.dispatchEvent(new Event('online'));
      win.dispatchEvent(new Event('offline'));
    };
    fireAll();
    expect(onChange).toHaveBeenCalledTimes(3);
    off();
    fireAll();
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});
