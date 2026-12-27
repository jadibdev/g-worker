/**
 * Persistence contract (spec §5.2), implemented by `PgStore` (production) and
 * `MemoryStore` (tests, demo). Both pass the shared contract suite in
 * `__tests__/store.contract.test.ts`.
 *
 * Timestamps come back as ISO-8601 strings. Fields that are unset come back
 * absent rather than `null`, as they did from Firestore. Database errors are
 * thrown, not swallowed.
 */

/**
 * A tenant row. Known fields map to columns (src/db/schema.ts); anything else
 * the app saves is kept in the row's `extra` JSONB and returned as is.
 */
export interface Client {
  id?: string;
  email?: string | null;
  /**
   * Decrypted OAuth refresh token. Server-side only: strip it before anything
   * crosses into the browser (dashboard `sanitizeClientForBrowser`).
   * Saving `null` deletes the stored credential.
   */
  refreshToken?: string | null;
  /** Whether a refresh token is stored. Safe to send to the browser. */
  hasRefreshToken?: boolean;
  status?: string;
  workerActive?: boolean;
  historyId?: string | null;
  /** ISO string on read; Gmail's epoch-millisecond string or number is accepted on write. */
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
  /** Gmail's id; the store falls back to a timestamp key when it is missing. */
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
  /** The 50 most recent, newest first. */
  activities: Activity[];
}

export interface ClientFull extends ClientWithActivities {
  /** Messages whose lock reached `completed`. Failed or in-flight ones are not listed. */
  processedMessageIds: string[];
  pendingDrafts: PendingDraft[];
  contacts: Record<string, unknown>;
}

/**
 * Result of the lease-based message lock (old spec §5.4).
 *
 * - Fresh lock: `{ acquired: true, existingDraftId: null, retryCount: 0 }`.
 * - Reclaimed (the row is `failed`, or `processing` with an expired lease, and
 *   its retry count is below 3): `acquired: true`, `retryCount` is the previous
 *   count + 1, and `existingDraftId` is any draft id the earlier attempt
 *   recorded. Check Gmail for it before creating another draft.
 * - Completed, actively leased, or out of retries: `acquired: false`, with the
 *   row's current `existingDraftId` and `retryCount`.
 * - Database errors are thrown, never reported as "not acquired".
 */
export interface MessageLock {
  acquired: boolean;
  existingDraftId: string | null;
  retryCount: number;
  /**
   * Only with `{ enforceAllowance: true }`: the account's work allowance or
   * triage backstop is used up, so nothing was leased (`acquired` is false).
   */
  allowanceExhausted?: boolean;
}

export interface MessageLockOptions {
  /** Lease length in ms (default 5 minutes). */
  leaseMs?: number;
  /**
   * Hosted allowance: refuse the lease, before any model call, when the account
   * has no work slot left (unless this message already holds one) or has used
   * its triage backstop (unless this message was already counted).
   * `allowanceExhausted` is true then. The counting itself is `chargeTriage`
   * and `reserveWorkSlot`, called as the pipeline reaches each model call.
   */
  enforceAllowance?: boolean;
}

/**
 * `released`: the attempt was refused by the allowance after taking the lease.
 * Like `failed`, but it gives back the retry the attempt used, so a message
 * that waits for allowance never runs out of retries.
 */
export type MessageLockOutcome = 'completed' | 'failed' | 'released';

/** Counters kept on the client row. Anything else is rejected. */
export type AnalyticsField = 'draftsCreated' | 'draftsSent' | 'emailsAnalyzed';

export interface Store {
  // --- clients ---
  getClientMeta(userId: string): Promise<Client | null>;
  getClientWithActivities(userId: string): Promise<ClientWithActivities | null>;
  getClientFull(userId: string): Promise<ClientFull | null>;
  /**
   * Creates or merges into the client. Only the fields given change. The
   * sub-collections (`activities`, `pendingDrafts`, `contacts`,
   * `processedMessageIds`) are upserted item by item, never replaced.
   */
  saveClient(userId: string, data: Partial<ClientFull>): Promise<void>;
  /** Clients the worker should sync: active, with a refresh token, approved or hired. */
  listActiveClients(): Promise<ClientRow[]>;
  updateWatchStatus(
    userId: string,
    historyId: string | number | null | undefined,
    expiration: string | number | null | undefined,
  ): Promise<void>;
  updateHeartbeat(userId: string): Promise<void>;
  /** Atomic `+1`. */
  incrementAnalytics(userId: string, field: AnalyticsField): Promise<void>;

  // --- activities ---
  /** Writes the activity, replacing any with the same id. */
  addActivity(userId: string, activity: Activity): Promise<void>;
  deleteActivity(userId: string, activityId: string | number): Promise<void>;

  // --- idempotency (lease lock, old spec §5.4) ---
  /** Takes or reclaims the processing lease for one message (default 5 minutes). See `MessageLock`. */
  acquireMessageLock(userId: string, messageId: string, leaseMs?: number | MessageLockOptions): Promise<MessageLock>;
  /** Records the Gmail draft id as soon as Gmail returns it, before any other write. */
  recordMessageDraftCreated(userId: string, messageId: string, draftId: string): Promise<void>;
  /**
   * Ends the lease. `completed` (the default) is terminal; `failed`, with the
   * error message, lets a later `acquireMessageLock` reclaim the row while
   * retries remain.
   */
  finalizeMessageLock(
    userId: string,
    messageId: string,
    outcome?: MessageLockOutcome,
    error?: string,
  ): Promise<void>;

  // --- hosted allowance (only called when `ENFORCE_EMAIL_ALLOWANCE` is on) ---
  /**
   * Counts the message against the triage backstop, once per message, just
   * before its triage call. False (nothing counted) when the account has
   * triaged `triageLimit` emails today (UTC): make no model call.
   */
  chargeTriage(userId: string, messageId: string): Promise<boolean>;
  /**
   * Reserves one of the account's `emailAllowance` work slots for the message,
   * once per message and atomically, so concurrent callers can't take more
   * than the allowance. Call it after triage says the email needs a reply and
   * before the draft model call. False when none is left: make no model call.
   * The slot stays held for a draft or an Amber card.
   */
  reserveWorkSlot(userId: string, messageId: string): Promise<boolean>;
  /**
   * Gives the message's slot back (no draft, no Amber card, or the attempt failed).
   * Does nothing if it holds none. A message that has used up its retries
   * (`finalizeMessageLock(..., 'failed')` at the limit, or a lease that expired
   * there) gives its slot back too: it can never produce work again.
   */
  releaseWorkSlot(userId: string, messageId: string): Promise<void>;
  /**
   * Counts one user-started model action outside the email pipeline (an
   * Amber answer or a correction) against the account's `redraftLimit`,
   * atomically. False when none is left: make no model call.
   */
  chargeRedraft(userId: string): Promise<boolean>;
  /**
   * Claims the account's one onboarding business-context inference. True the
   * first time only (atomic); false afterwards: make no model call.
   */
  claimOnboardingInference(userId: string): Promise<boolean>;
  /**
   * Gives an existing account back the usage kept under `fingerprint` (never
   * lowering a counter) and forgets the record. Does nothing without one, or
   * without the account.
   */
  restoreUsage(userId: string, fingerprint: string): Promise<void>;

  // --- drafts ---
  addPendingDraft(userId: string, draft: PendingDraft): Promise<void>;
  deletePendingDraft(userId: string, draftId: string): Promise<void>;

  // --- cabinet registry ---
  addFileToRegistry(userId: string, file: CabinetFileMeta): Promise<void>;
  getFileFromRegistry(userId: string, fileId: string): Promise<CabinetFileMeta | null>;
  /** In the order of `fileIds`; unknown ids are skipped. */
  getFilesFromRegistry(userId: string, fileIds: string[]): Promise<CabinetFileMeta[]>;
  hardDeleteFileFromRegistry(userId: string, fileId: string): Promise<void>;

  // --- sync ---
  /**
   * Takes a per-tenant lease in one atomic statement; resolves `true` when this
   * process now owns the sync, `false` while another holder's lease is live.
   */
  claimTenantSync(userId: string, leaseSeconds: number): Promise<boolean>;
  /**
   * Ends the per-tenant lease early so the next sync tick can claim it.
   * Call it only while your own lease from `claimTenantSync` is still live:
   * a live lease can't have been claimed by anyone else, so the one released
   * is yours. Once it may have expired, let it run out instead.
   */
  releaseTenantSync(userId: string): Promise<void>;
}

/**
 * Methods today's call sites still use that are not part of `Store`. Both
 * stores implement them as thin shims so call sites change little.
 * @deprecated Each one is renamed, replaced or deleted by P5/P6.
 */
export interface LegacyStoreMethods {
  /** Alias of `getClientFull`. */
  getClient(userId: string): Promise<ClientFull | null>;
  /** Alias of `listActiveClients`. */
  getActiveClients(): Promise<ClientRow[]>;
  /** Alias of `addActivity`. */
  logActivity(userId: string, activity: Activity): Promise<void>;
  /** Active clients whose Gmail watch expires within `thresholdMs` (or is unknown). */
  getClientsForWatchRenewal(thresholdMs?: number): Promise<ClientRow[]>;
  /**
   * Deletes the account and everything under it. With `keepUsageAs`, what it
   * had used is first kept under that fingerprint (the larger value of each,
   * if one is already kept), in the same transaction.
   */
  deleteClient(userId: string, options?: { keepUsageAs?: string }): Promise<void>;
  listClients(): Promise<ClientRow[]>;
}

/** What `createServices` returns as `store` until P5/P6 migrate the last legacy callers. */
export type TransitionalStore = Store & LegacyStoreMethods;
