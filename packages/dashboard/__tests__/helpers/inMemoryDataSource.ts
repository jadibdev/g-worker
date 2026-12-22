import { contextFromForm } from '../../src/lib/businessContext';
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
} from '../../src/data/types';

export interface InMemoryData {
  client: DashboardClient;
  activities: DashboardActivity[];
  cabinet: CabinetItem[];
}

/**
 * A complete source with no server behind it: JSON state, change notification
 * and `reset()`. It proves the interface can be implemented in the browser.
 */
export class InMemoryDataSource implements DashboardDataSource {
  readonly polled = false;
  readonly #initial: string;
  readonly #listeners = new Set<() => void>();
  #data: InMemoryData | null;

  constructor(data: InMemoryData) {
    this.#initial = JSON.stringify(data);
    this.#data = JSON.parse(this.#initial);
  }

  subscribe(onChange: () => void) {
    this.#listeners.add(onChange);
    return () => void this.#listeners.delete(onChange);
  }

  #change(mutate: (data: InMemoryData) => void) {
    if (this.#data) mutate(this.#data);
    for (const listener of [...this.#listeners]) listener();
  }

  #patchActivity(id: ActivityId, patch: Partial<DashboardActivity>) {
    this.#change(data => {
      data.activities = data.activities.map(a => (a.id === id ? { ...a, ...patch } : a));
    });
  }

  async getClient(): Promise<ClientRead> {
    const data = this.#data;
    return { ok: true, client: data && structuredClone({ ...data.client, activities: data.activities }) };
  }

  async getClientMeta() {
    return this.#data && structuredClone(this.#data.client);
  }

  async getCabinetItems() {
    return structuredClone(this.#data?.cabinet ?? []);
  }

  async setWorkerActive(active: boolean) {
    this.#change(data => void (data.client.workerActive = active));
  }

  async setTone(tone: string) {
    this.#change(data => void (data.client.tone = tone));
  }

  async saveBusinessContext(form: Partial<ContextForm>) {
    this.#change(data => void (data.client.businessContext = contextFromForm(form)));
  }

  async disconnect() {
    this.#data = null;
    this.#change(() => {});
  }

  async submitContext(activityId: ActivityId, answer: string) {
    this.#patchActivity(activityId, { type: 'draft', missingContext: undefined, draftBody: `Reply using: ${answer}` });
  }

  async submitPositiveFeedback() {
    this.#change(() => {});
  }

  async submitCorrection() {
    this.#change(() => {});
  }

  async approveAndSendDraft(activityId: ActivityId, updatedBody?: string) {
    this.#patchActivity(activityId, { type: 'sent', ...(updatedBody ? { draftBody: updatedBody } : {}) });
  }

  async uploadToCabinet({ file, description, type }: CabinetUpload): Promise<CabinetResult> {
    const item: CabinetItem = { id: `file_${file.name}`, name: file.name, size: file.size, type, description };
    this.#change(data => void data.cabinet.push(item));
    return { success: true, item };
  }

  async removeFromCabinet(fileId: string): Promise<CabinetResult> {
    if (!this.#data?.cabinet.some(i => i.id === fileId)) return { success: false, error: 'Not found' };
    this.#change(data => void (data.cabinet = data.cabinet.filter(i => i.id !== fileId)));
    return { success: true };
  }

  async reset() {
    this.#data = JSON.parse(this.#initial);
    this.#change(() => {});
  }
}
