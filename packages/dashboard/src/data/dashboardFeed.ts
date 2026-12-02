import { StaleAppError } from './types';
import type { CabinetItem, DashboardClient, DashboardDataSource } from './types';

/** What a page reads: `home` includes activities, `settings` skips the Cabinet. */
export type DashboardView = 'home' | 'cabinet' | 'settings';

/** Well inside the 60 s heartbeat window behind `isWorkerLive`. */
export const IDLE_POLL_MS = 20_000;
export const SCANNING_POLL_MS = 5_000;

export interface DashboardState {
  isLoading: boolean;
  /** The page is older than the backend; offer a reload. Never goes back to false. */
  updateAvailable: boolean;
  client: DashboardClient | null;
  cabinetItems: CabinetItem[];
  /** The worker toggle, including a click that isn't confirmed yet. */
  workerActive: boolean;
}

/** The browser facts polling depends on, injectable so tests need no DOM. */
export interface FeedEnvironment {
  /** Visible and online. */
  isActive(): boolean;
  /** Calls `onChange` when `isActive()` may have changed. */
  subscribe(onChange: () => void): () => void;
  reload(): void;
}

export const browserEnvironment: FeedEnvironment = {
  isActive: () => document.visibilityState === 'visible' && navigator.onLine,
  subscribe(onChange) {
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('online', onChange);
    window.addEventListener('offline', onChange);
    return () => {
      document.removeEventListener('visibilitychange', onChange);
      window.removeEventListener('online', onChange);
      window.removeEventListener('offline', onChange);
    };
  },
  reload: () => window.location.reload(),
};

/** `client` is absent when it couldn't be read, so the last one stays on screen. */
type ReadResult = { client?: DashboardClient | null; cabinetItems?: CabinetItem[] };

const INITIAL_STATE: DashboardState = {
  isLoading: true,
  updateAvailable: false,
  client: null,
  cabinetItems: [],
  workerActive: true,
};

/**
 * One page's live data. Reads never overlap: a refresh requested while one is
 * running starts when it ends. After a mutation the running read is also
 * thrown away, since the server may have answered it before the mutation.
 *
 * A plain class so the timing rules are testable without rendering React.
 */
export class DashboardFeed {
  readonly #source: DashboardDataSource;
  readonly #view: DashboardView;
  readonly #env: FeedEnvironment;
  readonly #listeners = new Set<() => void>();

  #state = INITIAL_STATE;
  #running = false;
  #wasActive = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #inFlight = false;
  #queued = false;
  /** Bumped to make the read in flight stale. */
  #epoch = 0;
  #toggle: { value: boolean; settled: boolean } | null = null;

  constructor(source: DashboardDataSource, view: DashboardView, env: FeedEnvironment = browserEnvironment) {
    this.#source = source;
    this.#view = view;
    this.#env = env;
  }

  getState = (): DashboardState => this.#state;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /**
   * Loads once, even in a hidden or offline page, so it never sticks on
   * "Loading...". Then keeps the data fresh until the returned cleanup runs.
   */
  start = (): (() => void) => {
    this.#running = true;
    this.#wasActive = this.#env.isActive();
    const offSource = this.#source.subscribe(this.#onMutation);
    const offEnv = this.#env.subscribe(this.#onActivity);
    this.#request();
    return () => {
      this.#running = false;
      this.#queued = false;
      this.#epoch += 1;
      clearTimeout(this.#timer);
      offSource();
      offEnv();
    };
  };

  /** Shows the new value at once; the refresh after the mutation confirms or reverts it. */
  toggleWorker = async (active: boolean): Promise<void> => {
    const toggle = { value: active, settled: false };
    this.#toggle = toggle;
    this.#update({ workerActive: active });
    try {
      await this.#source.setWorkerActive(active);
    } catch (err) {
      if (err instanceof StaleAppError) this.#env.reload();
      else console.error(err);
    } finally {
      toggle.settled = true;
    }
  };

  #onMutation = () => {
    this.#epoch += 1;
    this.#request();
  };

  #onActivity = () => {
    const active = this.#env.isActive();
    if (active === this.#wasActive) return;
    this.#wasActive = active;
    if (active) this.#request();
    else clearTimeout(this.#timer);
  };

  #request() {
    if (!this.#running) return;
    clearTimeout(this.#timer);
    if (this.#inFlight) this.#queued = true;
    else void this.#load();
  }

  async #load() {
    const epoch = this.#epoch;
    this.#inFlight = true;
    try {
      const result = await this.#read();
      if (epoch === this.#epoch) this.#apply(result);
    } catch (err) {
      if (epoch === this.#epoch) {
        const stale = err instanceof StaleAppError;
        if (!stale) console.error(err);
        this.#update({ isLoading: false, updateAvailable: this.#state.updateAvailable || stale });
      }
    } finally {
      this.#inFlight = false;
    }
    if (!this.#running) return;
    if (this.#queued) {
      this.#queued = false;
      void this.#load();
    } else {
      this.#schedule();
    }
  }

  async #read(): Promise<ReadResult> {
    if (this.#view === 'settings') return { client: await this.#source.getClientMeta() };
    if (this.#view === 'cabinet') {
      const [client, cabinetItems] = await Promise.all([this.#source.getClientMeta(), this.#source.getCabinetItems()]);
      return { client, cabinetItems };
    }
    const [read, cabinetItems] = await Promise.all([this.#source.getClient(), this.#source.getCabinetItems()]);
    return read.ok ? { client: read.client, cabinetItems } : { cabinetItems };
  }

  #apply(result: ReadResult) {
    const next: Partial<DashboardState> = { ...result, isLoading: false };
    if (result.client) {
      if (this.#toggle?.settled) this.#toggle = null;
      next.workerActive = this.#toggle?.value ?? result.client.workerActive ?? true;
    }
    this.#update(next);
  }

  #schedule() {
    if (!this.#source.polled || !this.#env.isActive()) return;
    const scanStatus = this.#state.client?.scanStatus;
    const scanning = scanStatus === 'queued' || scanStatus === 'scanning';
    this.#timer = setTimeout(() => this.#request(), scanning ? SCANNING_POLL_MS : IDLE_POLL_MS);
  }

  #update(patch: Partial<DashboardState>) {
    this.#state = { ...this.#state, ...patch };
    for (const listener of [...this.#listeners]) listener();
  }
}
