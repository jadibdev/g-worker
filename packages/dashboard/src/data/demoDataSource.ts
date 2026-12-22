import { contextFromForm } from '../lib/businessContext';
import type { DemoFixtures } from './demoFixtures';
import type {
  ContextForm,
  ActivityId,
  CabinetItem,
  CabinetResult,
  CabinetUpload,
  ClientRead,
  DashboardActivity,
  DashboardClient,
  DashboardDataSource,
} from './types';

/** The part of `localStorage` the demo uses, injectable for tests. */
export interface DemoStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEMO_STORAGE_KEY = 'g-worker-demo';

/** What the visitor changed, on top of the fixtures. Everything stays in the browser. */
interface DemoState {
  /** Which fixtures this state was built from; a new recording starts over. */
  fixturesId: string;
  client: Omit<DashboardClient, 'activities'>;
  activities: DashboardActivity[];
  cabinet: CabinetItem[];
  /** Amber cards already answered (they offer no more suggestions). */
  answered: ActivityId[];
  /** "Teach G-worker" corrections, kept as typed (the demo has no model to generalize them). */
  learnedRules: string[];
  nextId: number;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const fixturesIdOf = (f: DemoFixtures) =>
  [f.version, f.placeholder ? 'placeholder' : 'recorded', f.recording.recordedAt, f.recording.models.fast, f.recording.models.smart, f.activities.length].join('|');

const newestFirst = (a: DashboardActivity, b: DashboardActivity) => String(b.timestamp).localeCompare(String(a.timestamp));

/** The browser's localStorage, or nothing (server render, disabled storage). */
function browserStorage(): DemoStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The public demo's data (spec §7): a recorded run of the real pipeline,
 * played back in the browser. Every change the visitor makes (sending a
 * draft, answering an Amber card, toggles, Cabinet files) is kept in
 * `localStorage`, and `reset()` restores the recording. It has no server
 * side: nothing here reaches Gmail, a database or a model.
 */
export class DemoDataSource implements DashboardDataSource {
  readonly polled = false;
  readonly fixtures: DemoFixtures;
  readonly #storage: () => DemoStorage | null;
  readonly #now: () => Date;
  readonly #listeners = new Set<() => void>();
  #state: DemoState | null = null;

  constructor(
    fixtures: DemoFixtures,
    options: { storage?: () => DemoStorage | null; now?: () => Date } = {},
  ) {
    this.fixtures = fixtures;
    this.#storage = options.storage ?? browserStorage;
    this.#now = options.now ?? (() => new Date());
  }

  subscribe(onChange: () => void): () => void {
    this.#listeners.add(onChange);
    return () => {
      this.#listeners.delete(onChange);
    };
  }

  // --- State ---------------------------------------------------------------

  #initial(): DemoState {
    const { client, cabinet, activities } = clone(this.fixtures);
    return {
      fixturesId: fixturesIdOf(this.fixtures),
      client: {
        email: client.email,
        hasRefreshToken: true,
        workerActive: client.workerActive ?? true,
        isWorkerLive: true,
        scanStatus: 'complete',
        businessContext: client.businessContext,
        tone: client.tone,
        emailsAnalyzed: client.emailsAnalyzed ?? 0,
        draftsCreated: client.draftsCreated ?? 0,
        draftsSent: client.draftsSent ?? 0,
      },
      activities,
      cabinet,
      answered: [],
      learnedRules: [],
      nextId: 1,
    };
  }

  /** Loaded lazily, so constructing the source on the server touches no browser API. */
  #read(): DemoState {
    if (this.#state) return this.#state;
    let saved: DemoState | null = null;
    try {
      const raw = this.#storage()?.getItem(DEMO_STORAGE_KEY);
      saved = raw ? (JSON.parse(raw) as DemoState) : null;
    } catch {
      saved = null; // unreadable or corrupt: start from the recording
    }
    const valid = saved && saved.fixturesId === fixturesIdOf(this.fixtures) && Array.isArray(saved.activities) && Array.isArray(saved.cabinet);
    this.#state = valid ? saved! : this.#initial();
    return this.#state;
  }

  #write(state: DemoState) {
    this.#state = state;
    try {
      this.#storage()?.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Full or disabled storage: the change still holds until the page reloads.
    }
  }

  /** Applies a change and notifies, whether it succeeded or failed (the seam's contract). */
  async #mutate<T>(change: (state: DemoState) => T): Promise<T> {
    try {
      const next = clone(this.#read());
      const result = change(next);
      this.#write(next);
      return result;
    } finally {
      for (const listener of [...this.#listeners]) listener();
    }
  }

  // --- Reads ---------------------------------------------------------------

  async getClient(): Promise<ClientRead> {
    const state = this.#read();
    const activities = clone(state.activities)
      .sort(newestFirst)
      .map(activity => this.#withSuggestions(activity, state));
    return { ok: true, client: { ...clone(state.client), activities } };
  }

  async getClientMeta(): Promise<DashboardClient | null> {
    return clone(this.#read().client);
  }

  async getCabinetItems(): Promise<CabinetItem[]> {
    return clone(this.#read().cabinet);
  }

  #withSuggestions(activity: DashboardActivity, state: DemoState): DashboardActivity {
    const answers = this.fixtures.amberAnswers[String(activity.id)];
    if (!answers?.length || activity.type !== 'context_needed' || state.answered.includes(activity.id)) return activity;
    return { ...activity, suggestedAnswers: answers.map(({ id, text }) => ({ id, text })) };
  }

  // --- Changes -------------------------------------------------------------

  setWorkerActive(active: boolean) {
    return this.#mutate(state => {
      state.client.workerActive = active;
    });
  }

  setTone(tone: string) {
    return this.#mutate(state => {
      state.client.tone = tone;
    });
  }

  saveBusinessContext(form: Partial<ContextForm>) {
    return this.#mutate(state => {
      state.client.businessContext = contextFromForm(form);
    });
  }

  /** The demo has no Gmail to disconnect; it starts over instead. */
  disconnect() {
    return this.reset();
  }

  /** Plays back the recorded redraft for the suggested answer the visitor picked. */
  submitContext(activityId: ActivityId, answer: string) {
    return this.#mutate(state => {
      const card = state.activities.find(a => a.id === activityId && a.type === 'context_needed');
      const recorded = this.fixtures.amberAnswers[String(activityId)]?.find(a => a.text === answer);
      if (!card || !recorded || state.answered.includes(activityId)) {
        throw new Error('In the demo, answer an Amber card by picking one of its suggested answers.');
      }
      const next = clone(recorded.outcome.activity);
      state.activities = state.activities.filter(a => a.id !== activityId && a.id !== next.id);
      state.activities.push(next);
      state.answered.push(activityId);
      if (recorded.outcome.action === 'draft') state.client.draftsCreated = (state.client.draftsCreated ?? 0) + 1;
    });
  }

  submitPositiveFeedback() {
    return this.#mutate(() => {});
  }

  submitCorrection(_activityId: ActivityId, correction: string) {
    return this.#mutate(state => {
      state.learnedRules.push(correction);
    });
  }

  /** Simulated: the card moves to Sent and the mock Gmail pane shows it. Nothing is sent. */
  approveAndSendDraft(activityId: ActivityId, updatedBody?: string) {
    return this.#mutate(state => {
      const index = state.activities.findIndex(a => a.id === activityId);
      const activity = state.activities[index];
      if (!activity?.draftId || activity.isSent) return;
      state.activities[index] = {
        ...activity,
        type: 'sent',
        status: 'sent',
        isSent: true,
        description: `Draft sent for "${activity.subject}"`,
        draftBody: updatedBody || activity.draftBody,
        sentAt: this.#now().toISOString(),
      };
      state.client.draftsSent = (state.client.draftsSent ?? 0) + 1;
    });
  }

  /** Keeps the file's name, type and size only; its contents are never read. */
  uploadToCabinet({ file, description, type }: CabinetUpload): Promise<CabinetResult> {
    return this.#mutate(state => {
      const item: CabinetItem = {
        id: `demo-upload-${state.nextId++}`,
        name: file.name,
        type: type || 'Other',
        size: file.size,
        uploadedAt: this.#now().toISOString(),
        description: description || '',
      };
      // Same rule as the real Cabinet: a file with the same name replaces the old one.
      state.cabinet = state.cabinet.filter(f => f.name.toLowerCase() !== file.name.toLowerCase());
      state.cabinet.push(item);
      return { success: true, item } as const;
    });
  }

  removeFromCabinet(fileId: string): Promise<CabinetResult> {
    return this.#mutate(state => {
      if (!state.cabinet.some(f => f.id === fileId)) return { success: false, error: 'File pointer not found in Cabinet.' } as const;
      state.cabinet = state.cabinet.filter(f => f.id !== fileId);
      return { success: true } as const;
    });
  }

  /** Back to the recording, here and in storage. */
  reset() {
    return this.#mutate(state => {
      Object.assign(state, this.#initial());
    });
  }
}
