/**
 * Postgres schema (spec §5.3, from old spec §5.1).
 *
 * Changes from the old spec: no billing, trial, upgrade or approval columns, no
 * `auth_rate_limits`, no Supabase grants or RLS, and no RPC functions (their
 * logic lives in `PgStore` as single SQL statements). `activities.trace` holds
 * the pipeline trace (§6.3).
 *
 * The JS property names are the field names the app already uses, so a row
 * maps onto a `Client` / `Activity` / ... without a rename table. Fields the
 * app writes that have no column are kept in each table's `extra` JSONB, so
 * nothing that used to round-trip through Firestore is silently dropped.
 *
 * After changing this file run `npm run db:generate -w @g-worker/adk` and
 * commit the generated migration.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const extra = () =>
  jsonb('extra')
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'::jsonb`);

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const clients = pgTable(
  'clients',
  {
    /** Lowercased Gmail address. */
    id: text('id').primaryKey(),
    email: text('email'),
    name: text('name'),
    status: text('status'),
    workerActive: boolean('worker_active').notNull().default(true),
    agentActive: boolean('agent_active'),
    /** Mirrors whether a `client_credentials` row exists; safe to send to the browser. */
    hasRefreshToken: boolean('has_refresh_token').notNull().default(false),
    tone: text('tone'),
    representationMode: text('representation_mode'),
    categories: jsonb('categories').$type<Record<string, boolean>>(),
    businessContext: jsonb('business_context'),
    workerIdentity: jsonb('worker_identity'),
    learnedRules: jsonb('learned_rules').$type<unknown[]>(),
    /** Ids of the active cabinet files (metadata in `cabinet_files`). */
    cabinet: text('cabinet').array(),
    draftedThreads: text('drafted_threads').array(),
    draftsCreated: integer('drafts_created').notNull().default(0),
    draftsSent: integer('drafts_sent').notNull().default(0),
    emailsAnalyzed: integer('emails_analyzed').notNull().default(0),
    /** Emails this account may have processed in total. Enforced only when `ENFORCE_EMAIL_ALLOWANCE` is on. */
    emailAllowance: integer('email_allowance').notNull().default(15),
    /** Emails that ended in real work (a draft or an Amber card), counted once each against `emailAllowance`. */
    emailsUsed: integer('emails_used').notNull().default(0),
    /** Backstop on model cost: most emails triaged in one UTC day, whatever the result. Enforced only with the allowance. */
    triageLimit: integer('triage_limit').notNull().default(100),
    /** Emails triaged on `triageDay`, counted once each against `triageLimit`. An older day counts as none. */
    emailsTriaged: integer('emails_triaged').notNull().default(0),
    triageDay: date('triage_day'),
    /** Model actions the user starts outside the email pipeline (an Amber answer, a correction): most in total. Enforced only with the allowance. */
    redraftLimit: integer('redraft_limit').notNull().default(10),
    /** Those actions so far, one each against `redraftLimit`. */
    redraftsUsed: integer('redrafts_used').notNull().default(0),
    /** The onboarding business-context inference runs once per account; set when it starts. Enforced only with the allowance. */
    inferenceClaimed: boolean('inference_claimed').notNull().default(false),
    scanStatus: text('scan_status'),
    scanProgress: integer('scan_progress'),
    scanLockedAt: tstz('scan_locked_at'),
    scanCompletedAt: tstz('scan_completed_at'),
    /** When the last finished Scan & draft started: the next one looks only at mail since then. Null before the first. */
    scannedThrough: tstz('scanned_through'),
    historyId: text('history_id'),
    watchExpiration: tstz('watch_expiration'),
    /** Per-tenant sync lease (`claimTenantSync`). */
    syncLeaseUntil: tstz('sync_lease_until'),
    lastHeartbeat: tstz('last_heartbeat'),
    extra: extra(),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_clients_active_worker').on(t.status, t.workerActive, t.hasRefreshToken)],
);

/** Server-only. `encryptedRefreshToken` is `v1:<ivHex>:<tagHex>:<cipherHex>` (utils/tokenCrypto.ts). */
export const clientCredentials = pgTable('client_credentials', {
  userId: text('user_id')
    .primaryKey()
    .references(() => clients.id, { onDelete: 'cascade' }),
  encryptedRefreshToken: text('encrypted_refresh_token').notNull(),
  keyVersion: integer('key_version').notNull().default(1),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const activities = pgTable(
  'activities',
  {
    userId: text('user_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    category: text('category'),
    /** 'context_needed' | 'sent' | null */
    type: text('type'),
    status: text('status'),
    description: text('description'),
    threadId: text('thread_id'),
    emailId: text('email_id'),
    draftId: text('draft_id'),
    sender: text('sender'),
    subject: text('subject'),
    body: text('body'),
    draftBody: text('draft_body'),
    missingContext: text('missing_context'),
    requirements: jsonb('requirements'),
    contextHistory: jsonb('context_history'),
    attachments: jsonb('attachments'),
    rfcMessageId: text('rfc_message_id'),
    isSent: boolean('is_sent'),
    sentAt: tstz('sent_at'),
    /** Structured pipeline trace (spec §6.3). */
    trace: jsonb('trace'),
    timestamp: tstz('timestamp').notNull().defaultNow(),
    extra: extra(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    index('idx_activities_user_timestamp').on(t.userId, t.timestamp.desc()),
    index('idx_activities_user_thread').on(t.userId, t.threadId),
  ],
);

/** Lease-based idempotency state machine (old spec §5.4). */
/**
 * What a deleted account had used (hosted), so signing up again does not
 * restart the free allowance. Keyed by a keyed hash of the email: no address,
 * no content, and no link to `clients`. Consumed on the next sign-up.
 */
export const deletedUsage = pgTable('deleted_usage', {
  fingerprint: text('fingerprint').primaryKey(),
  emailsUsed: integer('emails_used').notNull(),
  emailsTriaged: integer('emails_triaged').notNull(),
  triageDay: date('triage_day'),
  redraftsUsed: integer('redrafts_used').notNull(),
  inferenceClaimed: boolean('inference_claimed').notNull(),
});

export const processedMessages = pgTable(
  'processed_messages',
  {
    userId: text('user_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    messageId: text('message_id').notNull(),
    threadId: text('thread_id'),
    /** 'processing' | 'completed' | 'failed' */
    status: text('status').notNull().default('processing'),
    lockedAt: tstz('locked_at').notNull().defaultNow(),
    leaseExpiresAt: tstz('lease_expires_at')
      .notNull()
      .default(sql`now() + interval '5 minutes'`),
    retryCount: integer('retry_count').notNull().default(0),
    /** Recorded as soon as Gmail returns the draft (`recordMessageDraftCreated`). */
    gmailDraftId: text('gmail_draft_id'),
    lastError: text('last_error'),
    /** True once this message has been counted against the account's triage backstop. */
    triageCounted: boolean('triage_counted').notNull().default(false),
    /** True while this message holds one of the account's work slots (`emails_used`). */
    slotHeld: boolean('slot_held').notNull().default(false),
    processedAt: tstz('processed_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.messageId] }),
    index('idx_processed_messages_lease').on(t.userId, t.status, t.leaseExpiresAt),
  ],
);

export const pendingDrafts = pgTable(
  'pending_drafts',
  {
    userId: text('user_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    draftId: text('draft_id').notNull(),
    messageId: text('message_id'),
    threadId: text('thread_id'),
    subject: text('subject'),
    rfcMessageId: text('rfc_message_id'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    extra: extra(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.draftId] })],
);

export const cabinetFiles = pgTable(
  'cabinet_files',
  {
    userId: text('user_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    name: text('name').notNull(),
    storageName: text('storage_name').notNull(),
    size: integer('size'),
    type: text('type'),
    description: text('description'),
    contentExcerpt: text('content_excerpt'),
    uploadedAt: tstz('uploaded_at').notNull().defaultNow(),
    extra: extra(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] })],
);

export const contacts = pgTable(
  'contacts',
  {
    userId: text('user_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.email] })],
);

/** Stored files when `BLOB_DRIVER=postgres` (blob/postgresBlobStore.ts). Keys start with the user id. */
export const blobs = pgTable('blobs', {
  key: text('key').primaryKey(),
  contentType: text('content_type').notNull(),
  data: bytea('data').notNull(),
});
