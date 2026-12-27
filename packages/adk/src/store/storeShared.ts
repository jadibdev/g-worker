/**
 * Rules shared by `PgStore` and `MemoryStore`, so both behave the same way
 * (the contract suite checks they do).
 */
import { getTableColumns } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { AnalyticsField } from '../types/store.ts';

/** A `failed` or expired row is reclaimed only while its retry count is below this. */
export const MAX_MESSAGE_RETRIES = 3;

/** Default processing lease for `acquireMessageLock`. */
export const DEFAULT_MESSAGE_LEASE_MS = 5 * 60 * 1000;

/**
 * Statuses `listActiveClients` returns: what the OAuth callback writes for an
 * account in ALLOWED_EMAILS ('approved', or an existing 'hired'). This is the
 * only status filter; the worker has no separate approval or trial gate.
 */
export const ACTIVE_STATUSES = ['approved', 'hired'] as const;

export const ANALYTICS_FIELDS: readonly AnalyticsField[] = ['draftsCreated', 'draftsSent', 'emailsAnalyzed'];

export function assertAnalyticsField(field: string): asserts field is AnalyticsField {
  if (!(ANALYTICS_FIELDS as readonly string[]).includes(field)) {
    throw new Error(`Invalid analytics field: ${field}`);
  }
}

/** The day the triage backstop counts in, as `YYYY-MM-DD` in UTC. */
export const utcDay = (): string => new Date().toISOString().slice(0, 10);

/**
 * Keys a caller may pass to `saveClient` that are derived or managed by the
 * store, so they are never written. (`refreshToken` and the sub-collections
 * are handled separately.)
 */
export const CLIENT_READ_ONLY_KEYS = new Set([
  'id',
  'hasRefreshToken',
  'createdAt',
  'updatedAt',
  'isWorkerLive',
  '_dbError',
  // Counters the allowance maintains atomically; a stale whole-object save must not reset them.
  'emailsUsed',
  'emailsTriaged',
  'triageDay',
  'redraftsUsed',
  'inferenceClaimed',
]);

/**
 * Parses a timestamp input: a Date, an ISO string, or epoch milliseconds as a
 * number or numeric string (Gmail's `watch.expiration` is the latter).
 * Returns `null` for null/empty/unparseable input.
 */
export function toDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  let date: Date;
  if (value instanceof Date) date = new Date(value.getTime());
  else if (typeof value === 'number') date = new Date(value);
  else if (typeof value === 'string' && /^\d+$/.test(value.trim())) date = new Date(Number(value));
  else if (typeof value === 'string') date = new Date(value);
  else return null;
  return Number.isNaN(date.getTime()) ? null : date;
}

export function toIso(value: unknown): string | undefined {
  return toDate(value)?.toISOString();
}

/** Drops `null` and `undefined` values, as Firestore reads omitted unset fields. */
export function compact<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out as T;
}

/** The sub-collection key used for an activity or pending draft without an id. */
export function fallbackId(): string {
  return Date.now().toString();
}

// --- Row mapping (both stores use the Drizzle table definitions) ---

export type Row = Record<string, unknown>;

/**
 * Splits app data into column values and `extra` for one table. Timestamp
 * columns get `Date`s, text columns get strings. `undefined` values and the
 * `skip` keys are dropped. Column keys the store manages itself
 * (`userId`, `extra`) are never taken from the caller.
 */
export function toColumns(
  table: PgTable,
  data: Row,
  skip: ReadonlySet<string> = new Set(),
): { values: Row; extra: Row } {
  const columns = getTableColumns(table);
  const values: Row = {};
  const extra: Row = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || skip.has(key) || key === 'userId' || key === 'extra') continue;
    const column = columns[key];
    if (!column) {
      extra[key] = value;
    } else if (column.columnType === 'PgTimestamp') {
      values[key] = toDate(value);
    } else if (column.columnType === 'PgText' && value !== null && typeof value !== 'string') {
      values[key] = String(value);
    } else {
      values[key] = value;
    }
  }
  return { values, extra };
}

/** Turns a stored row back into the app's shape: `extra` spread in, nulls dropped, dates as ISO. */
export function fromRow(row: Row): Row {
  const { extra, userId: _userId, ...rest } = row;
  const out: Row = { ...((extra as Row | null) ?? {}) };
  for (const [key, value] of Object.entries(rest)) {
    if (value === null || value === undefined) continue;
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}
