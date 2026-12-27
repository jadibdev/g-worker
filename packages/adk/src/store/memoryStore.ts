/**
 * In-memory `Store` for tests and the demo recorder. Same contract as
 * `PgStore` (the shared suite runs against both): rows are split into columns
 * and `extra` by the same Drizzle-derived mapping, so fields round-trip the
 * same way. Refresh tokens are kept in plain text; nothing is persisted.
 *
 * Every read and write deep-copies, so callers can't mutate stored state.
 */
import * as t from '../db/schema.ts';
import type {
  Activity,
  AnalyticsField,
  CabinetFileMeta,
  Client,
  ClientFull,
  ClientRow,
  ClientWithActivities,
  MessageLock,
  MessageLockOptions,
  MessageLockOutcome,
  PendingDraft,
  TransitionalStore,
} from '../types/store.ts';
import {
  ACTIVE_STATUSES,
  assertAnalyticsField,
  CLIENT_READ_ONLY_KEYS,
  DEFAULT_MESSAGE_LEASE_MS,
  fallbackId,
  fromRow,
  utcDay,
  MAX_MESSAGE_RETRIES,
  toColumns,
  type Row,
} from './storeShared.ts';

const ACTIVITY_LIMIT = 50;
const CLIENT_SUBCOLLECTION_KEYS = new Set(['activities', 'processedMessageIds', 'pendingDrafts', 'contacts', 'refreshToken']);

interface LockRow {
  status: 'processing' | 'completed' | 'failed';
  leaseExpiresAt: number;
  retryCount: number;
  gmailDraftId: string | null;
  lastError: string | null;
  triageCounted?: boolean;
  slotHeld?: boolean;
}

interface Tenant {
  row: Row;
  refreshToken: string | null;
  activities: Map<string, Row>;
  locks: Map<string, LockRow>;
  pendingDrafts: Map<string, Row>;
  cabinetFiles: Map<string, Row>;
  contacts: Map<string, Row>;
}

const clone = <T>(value: T): T => structuredClone(value);

/** Applies column values and merges `extra`, like the PgStore upserts. */
function merge(target: Row, values: Row, extra: Row): void {
  Object.assign(target, clone(values));
  target.extra = { ...((target.extra as Row) ?? {}), ...clone(extra) };
}

/** Each usage counter at its larger value (the triage count of the later day); the inference stays claimed once claimed. */
function largerUsage(a: Row | undefined, b: Row): Row {
  const larger = (key: string) => Math.max(Number(a?.[key] ?? 0), Number(b[key] ?? 0));
  const dayA = String(a?.triageDay ?? '');
  const dayB = String(b.triageDay ?? '');
  return {
    emailsUsed: larger('emailsUsed'),
    emailsTriaged: dayA === dayB ? larger('emailsTriaged') : Number((dayA > dayB ? a : b)?.emailsTriaged ?? 0),
    triageDay: (dayA > dayB ? dayA : dayB) || null,
    redraftsUsed: larger('redraftsUsed'),
    inferenceClaimed: Boolean(a?.inferenceClaimed || b.inferenceClaimed),
  };
}

const triagedToday = (row: Row): number => (row.triageDay === utcDay() ? Number(row.emailsTriaged ?? 0) : 0);

export class MemoryStore implements TransitionalStore {
  readonly #tenants = new Map<string, Tenant>();
  /** As the `deleted_usage` table. */
  readonly #deletedUsage = new Map<string, Row>();

  #tenant(userId: string): Tenant | undefined {
    return this.#tenants.get(userId);
  }

  /** Like a foreign key: writes to a sub-collection need the client to exist. */
  #requireTenant(userId: string): Tenant {
    const tenant = this.#tenants.get(userId);
    if (!tenant) throw new Error(`MemoryStore: no client ${userId}`);
    return tenant;
  }

  #toClient(tenant: Tenant): ClientRow {
    const client = fromRow(clone(tenant.row)) as ClientRow;
    if (tenant.refreshToken) client.refreshToken = tenant.refreshToken;
    return client;
  }

  // --- clients ---

  async getClientMeta(userId: string): Promise<Client | null> {
    const tenant = this.#tenant(userId);
    return tenant ? this.#toClient(tenant) : null;
  }

  #activities(tenant: Tenant): Activity[] {
    return [...tenant.activities.values()]
      .sort((a, b) => (b.timestamp as Date).getTime() - (a.timestamp as Date).getTime())
      .slice(0, ACTIVITY_LIMIT)
      .map((a) => fromRow(clone(a)) as Activity);
  }

  async getClientWithActivities(userId: string): Promise<ClientWithActivities | null> {
    const tenant = this.#tenant(userId);
    if (!tenant) return null;
    return { ...this.#toClient(tenant), id: userId, activities: this.#activities(tenant) };
  }

  async getClientFull(userId: string): Promise<ClientFull | null> {
    const tenant = this.#tenant(userId);
    if (!tenant) return null;
    return {
      ...this.#toClient(tenant),
      id: userId,
      activities: this.#activities(tenant),
      processedMessageIds: [...tenant.locks].filter(([, l]) => l.status === 'completed').map(([id]) => id),
      pendingDrafts: [...tenant.pendingDrafts.values()].map(
        (d) => ({ id: d.draftId, ...fromRow(clone(d)) }) as PendingDraft,
      ),
      contacts: Object.fromEntries([...tenant.contacts].map(([email, data]) => [email, clone(data)])),
    };
  }

  async saveClient(userId: string, data: Partial<ClientFull>): Promise<void> {
    const { activities, processedMessageIds, pendingDrafts, contacts, refreshToken } = data;
    const meta: Row = {};
    for (const [key, value] of Object.entries(data)) {
      if (!CLIENT_SUBCOLLECTION_KEYS.has(key)) meta[key] = value;
    }
    const { values, extra } = toColumns(t.clients, meta, CLIENT_READ_ONLY_KEYS);
    if (refreshToken !== undefined) values.hasRefreshToken = Boolean(refreshToken);

    let tenant = this.#tenant(userId);
    const now = new Date();
    if (!tenant) {
      tenant = {
        row: {
          id: userId,
          workerActive: true,
          hasRefreshToken: false,
          draftsCreated: 0,
          draftsSent: 0,
          emailsAnalyzed: 0,
          emailAllowance: 15,
          emailsUsed: 0,
          triageLimit: 100,
          emailsTriaged: 0,
          redraftLimit: 10,
          redraftsUsed: 0,
          inferenceClaimed: false,
          createdAt: now,
          extra: {},
        },
        refreshToken: null,
        activities: new Map(),
        locks: new Map(),
        pendingDrafts: new Map(),
        cabinetFiles: new Map(),
        contacts: new Map(),
      };
      this.#tenants.set(userId, tenant);
    }
    merge(tenant.row, values, extra);
    tenant.row.updatedAt = now;

    if (refreshToken !== undefined) tenant.refreshToken = refreshToken || null;
    for (const activity of activities ?? []) this.#writeActivity(tenant, activity, 'merge');
    for (const messageId of processedMessageIds ?? []) {
      const lock = tenant.locks.get(messageId);
      if (lock) {
        lock.status = 'completed';
      } else {
        tenant.locks.set(messageId, {
          status: 'completed',
          leaseExpiresAt: Date.now(),
          retryCount: 0,
          gmailDraftId: null,
          lastError: null,
        });
      }
    }
    for (const draft of pendingDrafts ?? []) this.#writePendingDraft(tenant, draft);
    for (const [email, contact] of Object.entries(contacts ?? {})) {
      tenant.contacts.set(email, { ...(tenant.contacts.get(email) ?? {}), ...clone((contact ?? {}) as Row) });
    }
  }

  async listActiveClients(): Promise<ClientRow[]> {
    return [...this.#tenants.values()]
      .filter(
        (tn) =>
          tn.row.workerActive === true &&
          tn.row.hasRefreshToken === true &&
          (ACTIVE_STATUSES as readonly unknown[]).includes(tn.row.status),
      )
      .map((tn) => this.#toClient(tn));
  }

  async updateWatchStatus(
    userId: string,
    historyId: string | number | null | undefined,
    expiration: string | number | null | undefined,
  ): Promise<void> {
    await this.saveClient(userId, {
      historyId: historyId ? historyId.toString() : null,
      ...(expiration !== undefined ? { watchExpiration: expiration } : {}),
    });
  }

  async updateHeartbeat(userId: string): Promise<void> {
    const tenant = this.#tenant(userId);
    if (tenant) tenant.row.lastHeartbeat = new Date();
  }

  async incrementAnalytics(userId: string, field: AnalyticsField): Promise<void> {
    assertAnalyticsField(field);
    const tenant = this.#tenant(userId);
    if (!tenant) return;
    tenant.row[field] = Number(tenant.row[field] ?? 0) + 1;
    tenant.row.updatedAt = new Date();
  }

  // --- activities ---

  #writeActivity(tenant: Tenant, activity: Activity, mode: 'merge' | 'replace'): void {
    const id = activity.id?.toString() || fallbackId();
    const { values, extra } = toColumns(t.activities, { ...activity, id });
    const existing = mode === 'merge' ? tenant.activities.get(id) : undefined;
    const row: Row = existing ?? { timestamp: new Date(), extra: {} };
    merge(row, values, extra);
    if (!row.timestamp) row.timestamp = new Date();
    tenant.activities.set(id, row);
  }

  async addActivity(userId: string, activity: Activity): Promise<void> {
    this.#writeActivity(this.#requireTenant(userId), activity, 'replace');
  }

  async deleteActivity(userId: string, activityId: string | number): Promise<void> {
    this.#tenant(userId)?.activities.delete(activityId.toString());
  }

  // --- idempotency: lease lock (old spec §5.4) ---

  async acquireMessageLock(
    userId: string,
    messageId: string,
    options: number | MessageLockOptions = {},
  ): Promise<MessageLock> {
    const { leaseMs = DEFAULT_MESSAGE_LEASE_MS, enforceAllowance = false }: MessageLockOptions =
      typeof options === 'number' ? { leaseMs: options } : options;
    // Synchronous from here on, so it is atomic within this process.
    const tenant = this.#requireTenant(userId);
    const now = Date.now();
    const lock = tenant.locks.get(messageId);

    // Same early check as PgStore: no model call is worth starting when the
    // reservation would refuse it.
    if (enforceAllowance) {
      const slotsUsedUp = Number(tenant.row.emailsUsed ?? 0) >= Number(tenant.row.emailAllowance ?? 15);
      const triageUsedUp = triagedToday(tenant.row) >= Number(tenant.row.triageLimit ?? 100);
      if ((slotsUsedUp && !lock?.slotHeld) || (triageUsedUp && !lock?.triageCounted)) {
        return { acquired: false, existingDraftId: null, retryCount: 0, allowanceExhausted: true };
      }
    }

    if (!lock) {
      tenant.locks.set(messageId, {
        status: 'processing',
        leaseExpiresAt: now + leaseMs,
        retryCount: 0,
        gmailDraftId: null,
        lastError: null,
      });
      return { acquired: true, existingDraftId: null, retryCount: 0 };
    }

    const reclaimable =
      lock.retryCount < MAX_MESSAGE_RETRIES &&
      (lock.status === 'failed' || (lock.status === 'processing' && lock.leaseExpiresAt < now));
    if (reclaimable) {
      lock.status = 'processing';
      lock.leaseExpiresAt = now + leaseMs;
      lock.retryCount += 1;
      return { acquired: true, existingDraftId: lock.gmailDraftId, retryCount: lock.retryCount };
    }
    this.#releaseDeadSlot(userId, messageId);
    return { acquired: false, existingDraftId: lock.gmailDraftId, retryCount: lock.retryCount };
  }

  async recordMessageDraftCreated(userId: string, messageId: string, draftId: string): Promise<void> {
    const lock = this.#tenant(userId)?.locks.get(messageId);
    if (lock) lock.gmailDraftId = draftId;
  }

  async finalizeMessageLock(
    userId: string,
    messageId: string,
    outcome: MessageLockOutcome = 'completed',
    error?: string,
  ): Promise<void> {
    if (outcome !== 'completed' && outcome !== 'failed' && outcome !== 'released') {
      throw new Error(`finalizeMessageLock: invalid outcome ${String(outcome)}`);
    }
    const lock = this.#tenant(userId)?.locks.get(messageId);
    if (!lock) return;
    lock.status = outcome === 'completed' ? 'completed' : 'failed';
    lock.lastError = outcome === 'failed' ? (error ?? null) : null;
    if (outcome === 'released') lock.retryCount = Math.max(lock.retryCount - 1, 0);
    lock.leaseExpiresAt = Date.now();
    if (outcome === 'failed') this.#releaseDeadSlot(userId, messageId);
  }

  // --- hosted allowance ---

  /** Counts or reserves once per message; false when the account's limit refuses. Atomic: synchronous. */
  #chargeOnce(kind: 'triage' | 'slot', userId: string, messageId: string): boolean {
    const tenant = this.#requireTenant(userId);
    const lock = tenant.locks.get(messageId);
    if (!lock) throw new Error(`MemoryStore: no lock for message ${messageId}`);
    const flag = kind === 'triage' ? 'triageCounted' : 'slotHeld';
    if (lock[flag]) return true;
    const counter = kind === 'triage' ? 'emailsTriaged' : 'emailsUsed';
    const limit = kind === 'triage' ? Number(tenant.row.triageLimit ?? 100) : Number(tenant.row.emailAllowance ?? 15);
    const used = kind === 'triage' ? triagedToday(tenant.row) : Number(tenant.row.emailsUsed ?? 0);
    if (used >= limit) return false;
    tenant.row[counter] = used + 1;
    if (kind === 'triage') tenant.row.triageDay = utcDay();
    tenant.row.updatedAt = new Date();
    lock[flag] = true;
    return true;
  }

  async chargeTriage(userId: string, messageId: string): Promise<boolean> {
    return this.#chargeOnce('triage', userId, messageId);
  }

  async reserveWorkSlot(userId: string, messageId: string): Promise<boolean> {
    return this.#chargeOnce('slot', userId, messageId);
  }

  async restoreUsage(userId: string, fingerprint: string): Promise<void> {
    const row = this.#tenant(userId)?.row;
    const kept = this.#deletedUsage.get(fingerprint);
    if (!row || !kept) return;
    Object.assign(row, largerUsage(kept, row), { updatedAt: new Date() });
    this.#deletedUsage.delete(fingerprint);
  }

  async chargeRedraft(userId: string): Promise<boolean> {
    const tenant = this.#requireTenant(userId);
    const used = Number(tenant.row.redraftsUsed ?? 0);
    if (used >= Number(tenant.row.redraftLimit ?? 10)) return false;
    tenant.row.redraftsUsed = used + 1;
    tenant.row.updatedAt = new Date();
    return true;
  }

  async claimOnboardingInference(userId: string): Promise<boolean> {
    const tenant = this.#requireTenant(userId);
    if (tenant.row.inferenceClaimed) return false;
    tenant.row.inferenceClaimed = true;
    tenant.row.updatedAt = new Date();
    return true;
  }

  /** As PgStore: a message that has used up its retries and is not running gives its slot back. */
  #releaseDeadSlot(userId: string, messageId: string): void {
    const tenant = this.#tenant(userId);
    const lock = tenant?.locks.get(messageId);
    if (!tenant || !lock?.slotHeld || lock.retryCount < MAX_MESSAGE_RETRIES) return;
    if (lock.status === 'failed' || lock.leaseExpiresAt < Date.now()) {
      lock.slotHeld = false;
      tenant.row.emailsUsed = Math.max(Number(tenant.row.emailsUsed ?? 0) - 1, 0);
      tenant.row.updatedAt = new Date();
    }
  }

  async releaseWorkSlot(userId: string, messageId: string): Promise<void> {
    const tenant = this.#tenant(userId);
    const lock = tenant?.locks.get(messageId);
    if (!tenant || !lock?.slotHeld) return;
    lock.slotHeld = false;
    tenant.row.emailsUsed = Math.max(Number(tenant.row.emailsUsed ?? 0) - 1, 0);
    tenant.row.updatedAt = new Date();
  }

  // --- drafts ---

  #writePendingDraft(tenant: Tenant, draft: PendingDraft): void {
    const draftId = draft.draftId || fallbackId();
    const { values, extra } = toColumns(t.pendingDrafts, { ...draft, draftId }, new Set(['id']));
    const row: Row = tenant.pendingDrafts.get(draftId) ?? { createdAt: new Date(), extra: {} };
    merge(row, values, extra);
    tenant.pendingDrafts.set(draftId, row);
  }

  async addPendingDraft(userId: string, draft: PendingDraft): Promise<void> {
    this.#writePendingDraft(this.#requireTenant(userId), draft);
  }

  async deletePendingDraft(userId: string, draftId: string): Promise<void> {
    this.#tenant(userId)?.pendingDrafts.delete(draftId);
  }

  // --- cabinet registry ---

  async addFileToRegistry(userId: string, file: CabinetFileMeta): Promise<void> {
    if (!file?.id) return;
    const tenant = this.#requireTenant(userId);
    const { values, extra } = toColumns(t.cabinetFiles, file);
    const row: Row = tenant.cabinetFiles.get(file.id) ?? { uploadedAt: new Date(), extra: {} };
    merge(row, values, extra);
    if (!row.uploadedAt) row.uploadedAt = new Date();
    tenant.cabinetFiles.set(file.id, row);
  }

  async getFileFromRegistry(userId: string, fileId: string): Promise<CabinetFileMeta | null> {
    const row = this.#tenant(userId)?.cabinetFiles.get(fileId);
    return row ? (fromRow(clone(row)) as CabinetFileMeta) : null;
  }

  async getFilesFromRegistry(userId: string, fileIds: string[]): Promise<CabinetFileMeta[]> {
    if (!fileIds?.length) return [];
    const files = this.#tenant(userId)?.cabinetFiles;
    return fileIds.flatMap((id) => {
      const row = files?.get(id);
      return row ? [fromRow(clone(row)) as CabinetFileMeta] : [];
    });
  }

  async hardDeleteFileFromRegistry(userId: string, fileId: string): Promise<void> {
    this.#tenant(userId)?.cabinetFiles.delete(fileId);
  }

  // --- sync ---

  async claimTenantSync(userId: string, leaseSeconds: number): Promise<boolean> {
    const tenant = this.#tenant(userId);
    if (!tenant) return false;
    const now = Date.now();
    const until = tenant.row.syncLeaseUntil as Date | null | undefined;
    if (until && until.getTime() >= now) return false;
    tenant.row.syncLeaseUntil = new Date(now + leaseSeconds * 1000);
    return true;
  }

  async releaseTenantSync(userId: string): Promise<void> {
    const tenant = this.#tenant(userId);
    if (tenant) tenant.row.syncLeaseUntil = null;
  }

  // --- legacy shims (deprecated; see LegacyStoreMethods) ---

  getClient(userId: string): Promise<ClientFull | null> {
    return this.getClientFull(userId);
  }

  getActiveClients(): Promise<ClientRow[]> {
    return this.listActiveClients();
  }

  logActivity(userId: string, activity: Activity): Promise<void> {
    return this.addActivity(userId, activity);
  }

  async getClientsForWatchRenewal(thresholdMs = 48 * 60 * 60 * 1000): Promise<ClientRow[]> {
    const now = Date.now();
    return (await this.listActiveClients()).filter(
      (c) => !c.watchExpiration || new Date(c.watchExpiration).getTime() - now < thresholdMs,
    );
  }

  async deleteClient(userId: string, { keepUsageAs }: { keepUsageAs?: string } = {}): Promise<void> {
    const row = this.#tenant(userId)?.row;
    if (keepUsageAs && row) this.#deletedUsage.set(keepUsageAs, largerUsage(this.#deletedUsage.get(keepUsageAs), row));
    this.#tenants.delete(userId);
  }

  async listClients(): Promise<ClientRow[]> {
    return [...this.#tenants.values()].map((tn) => this.#toClient(tn));
  }
}
