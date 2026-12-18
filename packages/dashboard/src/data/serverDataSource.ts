import * as actions from '../app/actions';
import * as cabinetActions from '../app/cabinetActions';
import { StaleAppError } from './types';
import type {
  ActivityId,
  BusinessContext,
  ScanBatchResult,
  CabinetItem,
  CabinetResult,
  CabinetUpload,
  ClientRead,
  DashboardClient,
  DashboardDataSource,
} from './types';

/** A server action failed because the server was redeployed under this page. */
function isStaleApp(err: unknown): boolean {
  const message = err instanceof Error ? err.message : '';
  return message.includes('UnrecognizedActionError') || message.includes('fetch failed');
}

async function call<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (err) {
    throw isStaleApp(err) ? new StaleAppError(err) : err;
  }
}

function toCabinetResult(res: { success?: boolean; item?: CabinetItem; error?: string }): CabinetResult {
  return res.success ? { success: true, item: res.item } : { success: false, error: res.error ?? '' };
}

/**
 * The real dashboard's data: the existing server actions. This is the only
 * module that imports them (enforced by `__tests__/dataSourceSeam.test.ts`).
 * `DashboardFeed` does the polling.
 */
export class ServerDataSource implements DashboardDataSource {
  readonly polled = true;
  readonly #listeners = new Set<() => void>();

  subscribe(onChange: () => void): () => void {
    this.#listeners.add(onChange);
    return () => {
      this.#listeners.delete(onChange);
    };
  }

  /** Notifies on failure too, so an optimistic UI goes back to what the server has. */
  async #mutate<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await call(action);
    } finally {
      for (const listener of [...this.#listeners]) listener();
    }
  }

  async getClient(): Promise<ClientRead> {
    const data = await call(() => actions.getClientData());
    return data?._dbError ? { ok: false } : { ok: true, client: data ?? null };
  }

  async getClientMeta(): Promise<DashboardClient | null> {
    return (await call(() => actions.getMetadata())) ?? null;
  }

  async getCabinetItems(): Promise<CabinetItem[]> {
    return (await call(() => cabinetActions.getCabinetItems())) ?? [];
  }

  setWorkerActive(active: boolean) {
    return this.#mutate(() => actions.updateWorkerStatus(active));
  }

  setTone(tone: string) {
    return this.#mutate(() => actions.updateTone(tone));
  }

  setMarkAsRead(on: boolean) {
    return this.#mutate(() => actions.setMarkAsRead(on));
  }

  saveBusinessContext(context: BusinessContext) {
    return this.#mutate(() => actions.saveBusinessContext(context));
  }

  /** No notification: the caller redirects, and a refresh would first flash the signed-out page. */
  disconnect() {
    return call(() => actions.disconnectClient());
  }

  /** No notification: the caller redirects, as for `disconnect`. */
  deleteMyData(confirmation: string) {
    return call(() => actions.deleteMyData(confirmation));
  }

  submitContext(activityId: ActivityId, answer: string, fileIds: string[] = []) {
    return this.#mutate(() => actions.submitContextRule(activityId, answer, fileIds));
  }

  submitPositiveFeedback(activityId: ActivityId) {
    return this.#mutate(() => actions.submitPositiveFeedback(activityId));
  }

  submitCorrection(activityId: ActivityId, correction: string) {
    return this.#mutate(() => actions.submitCorrectionRule(activityId, correction));
  }

  approveAndSendDraft(activityId: ActivityId, updatedBody?: string) {
    return this.#mutate(() => actions.approveAndSendDraft(activityId, updatedBody));
  }

  scanAndDraft(): Promise<ScanBatchResult> {
    return this.#mutate(async () => {
      const res = await fetch('/api/scan', { method: 'POST' });
      const body = (await res.json().catch(() => null)) as ScanBatchResult | null;
      if (!body) throw new Error(`Scan & draft failed (${res.status}).`);
      return body;
    });
  }

  uploadToCabinet({ file, description, type }: CabinetUpload) {
    const formData = new FormData();
    formData.append('file', file);
    if (description !== undefined) formData.append('description', description);
    if (type !== undefined) formData.append('type', type);
    return this.#mutate(async () => toCabinetResult(await cabinetActions.uploadToCabinet(formData)));
  }

  removeFromCabinet(fileId: string) {
    return this.#mutate(async () => toCabinetResult(await cabinetActions.removeFromCabinet(fileId)));
  }
}
