/**
 * Postgres implementation of `Store` (spec §5.2–5.3), on Drizzle + postgres.js.
 *
 * - Refresh tokens live encrypted in `client_credentials` and are decrypted on
 *   read for server callers; `clients.has_refresh_token` mirrors their presence.
 * - The message lock and the tenant sync lease are single atomic SQL
 *   statements, so they are safe across processes and replicas.
 * - Errors are thrown. (Firestore's `ClientStore` logged and swallowed them.)
 */
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { getTableColumns } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Db, DbHandle } from '../db/client.ts';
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
import { decryptToken, encryptToken, parseTokenKey } from '../utils/tokenCrypto.ts';
import {
  ACTIVE_STATUSES,
  assertAnalyticsField,
  CLIENT_READ_ONLY_KEYS,
  DEFAULT_MESSAGE_LEASE_MS,
  fallbackId,
  fromRow,
  MAX_MESSAGE_RETRIES,
  toColumns,
  type Row,
} from './storeShared.ts';

/** Postgres.js client or transaction: both run tagged-template queries. */
type Sql = DbHandle['sql'];

class AllowanceExhausted extends Error {}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Exec = Db | Tx;

const ACTIVITY_LIMIT = 50;
const CLIENT_SUBCOLLECTION_KEYS = new Set(['activities', 'processedMessageIds', 'pendingDrafts', 'contacts', 'refreshToken']);

/** `SET col = excluded.col` for each given key: an upsert that changes only the fields provided. */
function excludedSet(table: PgTable, keys: string[]): Record<string, SQL> {
  const columns = getTableColumns(table);
  return Object.fromEntries(keys.map((key) => [key, sql.raw(`excluded."${columns[key]!.name}"`)]));
}

export interface PgStoreOptions {
  /** 32 bytes as 64 hex characters (`config.tokenEncryptionKey`). */
  tokenKey: string;
}

export class PgStore implements TransitionalStore {
  readonly #db: Db;
  readonly #sql: DbHandle['sql'];
  readonly #tokenKey: Buffer;

  constructor(handle: DbHandle, options: PgStoreOptions) {
    this.#db = handle.db;
    this.#sql = handle.sql;
    this.#tokenKey = parseTokenKey(options.tokenKey);
  }

  // --- clients ---

  #clientSelect() {
    return this.#db
      .select({ client: t.clients, token: t.clientCredentials.encryptedRefreshToken })
      .from(t.clients)
      .leftJoin(t.clientCredentials, eq(t.clientCredentials.userId, t.clients.id));
  }

  #toClient(row: { client: Row; token: string | null }): ClientRow {
    const client = fromRow(row.client) as ClientRow;
    if (row.token) client.refreshToken = decryptToken(row.token, this.#tokenKey);
    return client;
  }

  async getClientMeta(userId: string): Promise<Client | null> {
    const [row] = await this.#clientSelect().where(eq(t.clients.id, userId)).limit(1);
    return row ? this.#toClient(row) : null;
  }

  async #activities(userId: string): Promise<Activity[]> {
    const rows = await this.#db
      .select()
      .from(t.activities)
      .where(eq(t.activities.userId, userId))
      .orderBy(desc(t.activities.timestamp))
      .limit(ACTIVITY_LIMIT);
    return rows.map((r) => fromRow(r) as Activity);
  }

  async getClientWithActivities(userId: string): Promise<ClientWithActivities | null> {
    const [client, activities] = await Promise.all([this.getClientMeta(userId), this.#activities(userId)]);
    if (!client) return null;
    return { ...client, id: userId, activities };
  }

  async getClientFull(userId: string): Promise<ClientFull | null> {
    const [base, processed, drafts, contactRows] = await Promise.all([
      this.getClientWithActivities(userId),
      this.#db
        .select({ messageId: t.processedMessages.messageId })
        .from(t.processedMessages)
        .where(and(eq(t.processedMessages.userId, userId), eq(t.processedMessages.status, 'completed'))),
      this.#db.select().from(t.pendingDrafts).where(eq(t.pendingDrafts.userId, userId)),
      this.#db.select().from(t.contacts).where(eq(t.contacts.userId, userId)),
    ]);
    if (!base) return null;
    return {
      ...base,
      processedMessageIds: processed.map((p) => p.messageId),
      pendingDrafts: drafts.map((d) => ({ id: d.draftId, ...fromRow(d) }) as PendingDraft),
      contacts: Object.fromEntries(contactRows.map((c) => [c.email, c.data])),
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

    await this.#db.transaction(async (tx) => {
      await tx
        .insert(t.clients)
        .values({ ...values, id: userId, extra } as typeof t.clients.$inferInsert)
        .onConflictDoUpdate({
          target: t.clients.id,
          set: {
            ...excludedSet(t.clients, Object.keys(values)),
            extra: sql`${t.clients.extra} || excluded.extra`,
            updatedAt: sql`now()`,
          },
        });

      if (typeof refreshToken === 'string' && refreshToken) {
        const encryptedRefreshToken = encryptToken(refreshToken, this.#tokenKey);
        await tx
          .insert(t.clientCredentials)
          .values({ userId, encryptedRefreshToken })
          .onConflictDoUpdate({
            target: t.clientCredentials.userId,
            set: { encryptedRefreshToken, updatedAt: sql`now()` },
          });
      } else if (refreshToken !== undefined) {
        await tx.delete(t.clientCredentials).where(eq(t.clientCredentials.userId, userId));
      }

      for (const activity of activities ?? []) await this.#writeActivity(tx, userId, activity, 'merge');
      for (const messageId of processedMessageIds ?? []) {
        await tx
          .insert(t.processedMessages)
          .values({ userId, messageId, status: 'completed', leaseExpiresAt: sql`now()` })
          .onConflictDoUpdate({
            target: [t.processedMessages.userId, t.processedMessages.messageId],
            set: { status: 'completed', processedAt: sql`now()` },
          });
      }
      for (const draft of pendingDrafts ?? []) await this.#writePendingDraft(tx, userId, draft);
      for (const [email, contact] of Object.entries(contacts ?? {})) {
        await tx
          .insert(t.contacts)
          .values({ userId, email, data: (contact ?? {}) as Row })
          .onConflictDoUpdate({
            target: [t.contacts.userId, t.contacts.email],
            set: { data: sql`${t.contacts.data} || excluded.data` },
          });
      }
    });
  }

  async listActiveClients(): Promise<ClientRow[]> {
    const rows = await this.#clientSelect().where(
      and(
        eq(t.clients.workerActive, true),
        eq(t.clients.hasRefreshToken, true),
        inArray(t.clients.status, [...ACTIVE_STATUSES]),
      ),
    );
    return rows.map((r) => this.#toClient(r));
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
    await this.#db.update(t.clients).set({ lastHeartbeat: sql`now()` }).where(eq(t.clients.id, userId));
  }

  async incrementAnalytics(userId: string, field: AnalyticsField): Promise<void> {
    assertAnalyticsField(field);
    const column = t.clients[field];
    await this.#db
      .update(t.clients)
      .set({ [field]: sql`${column} + 1`, updatedAt: sql`now()` })
      .where(eq(t.clients.id, userId));
  }

  // --- activities ---

  async #writeActivity(exec: Exec, userId: string, activity: Activity, mode: 'merge' | 'replace'): Promise<void> {
    const id = activity.id?.toString() || fallbackId();
    const { values, extra } = toColumns(t.activities, { ...activity, id });
    if (mode === 'replace') {
      await exec.delete(t.activities).where(and(eq(t.activities.userId, userId), eq(t.activities.id, id)));
    }
    await exec
      .insert(t.activities)
      .values({ ...values, userId, id, extra } as typeof t.activities.$inferInsert)
      .onConflictDoUpdate({
        target: [t.activities.userId, t.activities.id],
        set: {
          ...excludedSet(t.activities, Object.keys(values)),
          extra: sql`${t.activities.extra} || excluded.extra`,
        },
      });
  }

  async addActivity(userId: string, activity: Activity): Promise<void> {
    await this.#db.transaction((tx) => this.#writeActivity(tx, userId, activity, 'replace'));
  }

  async deleteActivity(userId: string, activityId: string | number): Promise<void> {
    await this.#db
      .delete(t.activities)
      .where(and(eq(t.activities.userId, userId), eq(t.activities.id, activityId.toString())));
  }

  // --- idempotency: lease lock (old spec §5.4) ---

  async acquireMessageLock(
    userId: string,
    messageId: string,
    options: number | MessageLockOptions = {},
  ): Promise<MessageLock> {
    const { leaseMs = DEFAULT_MESSAGE_LEASE_MS, chargeAllowance = false }: MessageLockOptions =
      typeof options === 'number' ? { leaseMs: options } : options;
    if (!chargeAllowance) return this.#takeLease(this.#sql, userId, messageId, leaseMs);

    // Lease and charge commit together: when the allowance is used up, the
    // lease (a fresh row, or a reclaim that bumped retry_count) is rolled back,
    // so the message stays exactly as it was and costs nothing.
    try {
      return await this.#sql.begin(async (tx) => {
        const lock = await this.#takeLease(tx as unknown as Sql, userId, messageId, leaseMs);
        if (lock.acquired && !(await this.#chargeAllowance(tx as unknown as Sql, userId, messageId))) throw new AllowanceExhausted();
        return lock;
      });
    } catch (err) {
      if (err instanceof AllowanceExhausted) {
        return { acquired: false, existingDraftId: null, retryCount: 0, allowanceExhausted: true };
      }
      throw err;
    }
  }

  /** Counts the message once. False when it is new to the count and the account has no allowance left. */
  async #chargeAllowance(q: Sql, userId: string, messageId: string): Promise<boolean> {
    const first = await q`
      UPDATE processed_messages SET allowance_counted = true
      WHERE user_id = ${userId} AND message_id = ${messageId} AND NOT allowance_counted
      RETURNING 1`;
    if (first.length === 0) return true; // counted by an earlier attempt
    // The UPDATE takes the client row lock; the WHERE is re-checked under it.
    const charged = await q`
      UPDATE clients SET emails_used = emails_used + 1, updated_at = now()
      WHERE id = ${userId} AND emails_used < email_allowance
      RETURNING 1`;
    return charged.length > 0;
  }

  async #takeLease(q: Sql, userId: string, messageId: string, leaseMs: number): Promise<MessageLock> {
    // Each statement below is atomic on its own. Between them another worker
    // may win; the WHERE clauses re-check under the row lock, so at most one
    // caller gets `acquired: true` for a given state of the row.
    for (let attempt = 0; attempt < 3; attempt++) {
      const inserted = await q`
        INSERT INTO processed_messages (user_id, message_id, status, locked_at, lease_expires_at, retry_count)
        VALUES (${userId}, ${messageId}, 'processing', now(),
                now() + ${leaseMs}::double precision * interval '1 millisecond', 0)
        ON CONFLICT (user_id, message_id) DO NOTHING
        RETURNING retry_count`;
      if (inserted.length > 0) return { acquired: true, existingDraftId: null, retryCount: 0 };

      const reclaimed = await q`
        UPDATE processed_messages
        SET status = 'processing',
            locked_at = now(),
            lease_expires_at = now() + ${leaseMs}::double precision * interval '1 millisecond',
            retry_count = retry_count + 1
        WHERE user_id = ${userId}
          AND message_id = ${messageId}
          AND retry_count < ${MAX_MESSAGE_RETRIES}
          AND (status = 'failed' OR (status = 'processing' AND lease_expires_at < now()))
        RETURNING retry_count, gmail_draft_id`;
      const won = reclaimed[0];
      if (won) {
        return { acquired: true, existingDraftId: won.gmail_draft_id ?? null, retryCount: Number(won.retry_count) };
      }

      const [existing] = await q`
        SELECT retry_count, gmail_draft_id FROM processed_messages
        WHERE user_id = ${userId} AND message_id = ${messageId}`;
      if (existing) {
        return {
          acquired: false,
          existingDraftId: existing.gmail_draft_id ?? null,
          retryCount: Number(existing.retry_count),
        };
      }
      // The row was deleted (e.g. client removed) between statements: start over.
    }
    throw new Error(`acquireMessageLock: could not settle the lock for message ${messageId}`);
  }

  async recordMessageDraftCreated(userId: string, messageId: string, draftId: string): Promise<void> {
    await this.#db
      .update(t.processedMessages)
      .set({ gmailDraftId: draftId })
      .where(and(eq(t.processedMessages.userId, userId), eq(t.processedMessages.messageId, messageId)));
  }

  async finalizeMessageLock(
    userId: string,
    messageId: string,
    outcome: MessageLockOutcome = 'completed',
    error?: string,
  ): Promise<void> {
    if (outcome !== 'completed' && outcome !== 'failed') {
      throw new Error(`finalizeMessageLock: invalid outcome ${String(outcome)}`);
    }
    await this.#db
      .update(t.processedMessages)
      .set({
        status: outcome,
        lastError: outcome === 'failed' ? (error ?? null) : null,
        processedAt: sql`now()`,
        leaseExpiresAt: sql`now()`,
      })
      .where(and(eq(t.processedMessages.userId, userId), eq(t.processedMessages.messageId, messageId)));
  }

  // --- drafts ---

  async #writePendingDraft(exec: Exec, userId: string, draft: PendingDraft): Promise<void> {
    const draftId = draft.draftId || fallbackId();
    const { values, extra } = toColumns(t.pendingDrafts, { ...draft, draftId }, new Set(['id']));
    await exec
      .insert(t.pendingDrafts)
      .values({ ...values, userId, draftId, extra } as typeof t.pendingDrafts.$inferInsert)
      .onConflictDoUpdate({
        target: [t.pendingDrafts.userId, t.pendingDrafts.draftId],
        set: {
          ...excludedSet(t.pendingDrafts, Object.keys(values)),
          extra: sql`${t.pendingDrafts.extra} || excluded.extra`,
        },
      });
  }

  async addPendingDraft(userId: string, draft: PendingDraft): Promise<void> {
    await this.#writePendingDraft(this.#db, userId, draft);
  }

  async deletePendingDraft(userId: string, draftId: string): Promise<void> {
    await this.#db
      .delete(t.pendingDrafts)
      .where(and(eq(t.pendingDrafts.userId, userId), eq(t.pendingDrafts.draftId, draftId)));
  }

  // --- cabinet registry ---

  async addFileToRegistry(userId: string, file: CabinetFileMeta): Promise<void> {
    if (!file?.id) return;
    const { values, extra } = toColumns(t.cabinetFiles, file);
    await this.#db
      .insert(t.cabinetFiles)
      .values({ ...values, userId, extra } as typeof t.cabinetFiles.$inferInsert)
      .onConflictDoUpdate({
        target: [t.cabinetFiles.userId, t.cabinetFiles.id],
        set: {
          ...excludedSet(t.cabinetFiles, Object.keys(values)),
          extra: sql`${t.cabinetFiles.extra} || excluded.extra`,
        },
      });
  }

  async getFileFromRegistry(userId: string, fileId: string): Promise<CabinetFileMeta | null> {
    const [row] = await this.#db
      .select()
      .from(t.cabinetFiles)
      .where(and(eq(t.cabinetFiles.userId, userId), eq(t.cabinetFiles.id, fileId)))
      .limit(1);
    return row ? (fromRow(row) as CabinetFileMeta) : null;
  }

  async getFilesFromRegistry(userId: string, fileIds: string[]): Promise<CabinetFileMeta[]> {
    if (!fileIds?.length) return [];
    const rows = await this.#db
      .select()
      .from(t.cabinetFiles)
      .where(and(eq(t.cabinetFiles.userId, userId), inArray(t.cabinetFiles.id, fileIds)));
    const byId = new Map(rows.map((r) => [r.id, fromRow(r) as CabinetFileMeta]));
    return fileIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  }

  async hardDeleteFileFromRegistry(userId: string, fileId: string): Promise<void> {
    await this.#db
      .delete(t.cabinetFiles)
      .where(and(eq(t.cabinetFiles.userId, userId), eq(t.cabinetFiles.id, fileId)));
  }

  // --- sync ---

  async claimTenantSync(userId: string, leaseSeconds: number): Promise<boolean> {
    const claimed = await this.#sql`
      UPDATE clients
      SET sync_lease_until = now() + ${leaseSeconds}::double precision * interval '1 second'
      WHERE id = ${userId}
        AND (sync_lease_until IS NULL OR sync_lease_until < now())
      RETURNING id`;
    return claimed.length > 0;
  }

  async releaseTenantSync(userId: string): Promise<void> {
    await this.#sql`UPDATE clients SET sync_lease_until = NULL WHERE id = ${userId}`;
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

  async deleteClient(userId: string): Promise<void> {
    await this.#db.delete(t.clients).where(eq(t.clients.id, userId));
  }

  async listClients(): Promise<ClientRow[]> {
    return (await this.#clientSelect()).map((r) => this.#toClient(r));
  }
}
