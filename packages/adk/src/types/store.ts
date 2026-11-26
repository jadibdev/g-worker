/**
 * Persistence contract (spec §5.2).
 *
 * `Store` is the target interface that `PgStore` (production) and `MemoryStore`
 * (tests) implement in P2. Today's Firestore-backed `ClientStore` predates it:
 * it lacks four methods and returns a boolean from `acquireMessageLock`. Until
 * P2 lands, `createServices` hands out a `TransitionalStore`, which is the part
 * of `Store` that `ClientStore` already provides plus the legacy methods that
 * call sites still use.
 */

/** A tenant row. The shape is still loose; P2 tightens it with the Drizzle schema. */
export interface Client {
  id?: string;
  email?: string | null;
  refreshToken?: string | null;
  status?: string;
  workerActive?: boolean;
  historyId?: string | null;
  watchExpiration?: string | number | null;
  /** Cabinet file ids; metadata lives in the cabinet registry. */
  cabinet?: string[];
  learnedRules?: string[];
  [key: string]: unknown;
}

/** A client as returned by list queries: always carries its id. */
export type ClientRow = Client & { id: string };

export interface Activity {
  id?: string | number;
  timestamp?: string;
  category?: string;
  description?: string;
  [key: string]: unknown;
}

export interface PendingDraft {
  /** Gmail's id; today's store falls back to a timestamp key when it is missing. */
  draftId?: string | null;
  threadId?: string | null;
  subject?: string;
  [key: string]: unknown;
}

export interface CabinetFileMeta {
  id: string;
  name: string;
  /** Blob key under `${userId}/`. */
  storageName: string;
  type?: string;
  [key: string]: unknown;
}

export interface ClientWithActivities extends Client {
  id: string;
  activities: Activity[];
}

export interface ClientFull extends ClientWithActivities {
  processedMessageIds: string[];
  pendingDrafts: PendingDraft[];
  contacts: Record<string, unknown>;
}

/** Result of the lease-based message lock (old spec §5.4). */
export interface MessageLock {
  acquired: boolean;
  existingDraftId: string | null;
  retryCount: number;
}

export type AnalyticsField = 'draftsCreated' | 'draftsSent' | (string & {});

export interface Store {
  // --- clients ---
  getClientMeta(userId: string): Promise<Client | null>;
  getClientWithActivities(userId: string): Promise<ClientWithActivities | null>;
  getClientFull(userId: string): Promise<ClientFull | null>;
  saveClient(userId: string, data: Partial<ClientFull>): Promise<void>;
  listActiveClients(): Promise<ClientRow[]>;
  updateWatchStatus(
    userId: string,
    historyId: string | number | null | undefined,
    expiration: string | number | null | undefined,
  ): Promise<void>;
  updateHeartbeat(userId: string): Promise<void>;
  incrementAnalytics(userId: string, field: AnalyticsField): Promise<void>;

  // --- activities ---
  addActivity(userId: string, activity: Activity): Promise<void>;
  deleteActivity(userId: string, activityId: string | number): Promise<void>;

  // --- idempotency ---
  acquireMessageLock(userId: string, messageId: string): Promise<MessageLock>;
  recordMessageDraftCreated(userId: string, messageId: string, draftId: string): Promise<void>;
  finalizeMessageLock(userId: string, messageId: string): Promise<void>;

  // --- drafts ---
  addPendingDraft(userId: string, draft: PendingDraft): Promise<void>;
  deletePendingDraft(userId: string, draftId: string): Promise<void>;

  // --- cabinet registry ---
  addFileToRegistry(userId: string, file: CabinetFileMeta): Promise<void>;
  getFileFromRegistry(userId: string, fileId: string): Promise<CabinetFileMeta | null>;
  getFilesFromRegistry(userId: string, fileIds: string[]): Promise<CabinetFileMeta[]>;
  hardDeleteFileFromRegistry(userId: string, fileId: string): Promise<void>;

  // --- sync ---
  /** Takes a per-tenant lease; resolves `true` when this process owns the sync. */
  claimTenantSync(userId: string, leaseSeconds: number): Promise<boolean>;
}

/** Methods of `Store` that `ClientStore` does not implement yet (added in P2). */
export type StoreMethodsAddedInP2 =
  | 'listActiveClients'
  | 'acquireMessageLock'
  | 'recordMessageDraftCreated'
  | 'finalizeMessageLock'
  | 'claimTenantSync';

/**
 * Methods today's call sites use that are not part of `Store`.
 * @deprecated Each one is renamed, replaced or deleted by P2/P5/P6.
 */
export interface LegacyStoreMethods {
  /** Alias of `getClientFull`. */
  getClient(userId: string): Promise<ClientFull | null>;
  /** Replaced by `listActiveClients`. */
  getActiveClients(): Promise<ClientRow[]>;
  /** Alias of `addActivity`. */
  logActivity(userId: string, activity: Activity): Promise<void>;
  /** Replaced by the lease lock (`acquireMessageLock` → `finalizeMessageLock`). */
  addProcessedMessage(userId: string, messageId: string): Promise<void>;
  recordProcessedMessage(userId: string, messageId: string): Promise<void>;
  /** Boolean form of the lock; P2 returns a `MessageLock` instead. */
  acquireMessageLock(userId: string, messageId: string): Promise<boolean>;
  getClientsForWatchRenewal(thresholdMs?: number): Promise<ClientRow[]>;
  deleteClient(userId: string): Promise<void>;
  listClients(): Promise<ClientRow[]>;
  /** Admin approval gate; deleted in P6. */
  getPendingClients(): Promise<ClientRow[]>;
  /** Stripe; deleted in P6. */
  getClientByStripeCustomerId(customerId: string): Promise<ClientRow | null>;
}

/** What `createServices` returns as `store` until P2 swaps in `PgStore`. */
export type TransitionalStore = Omit<Store, StoreMethodsAddedInP2> & LegacyStoreMethods;
