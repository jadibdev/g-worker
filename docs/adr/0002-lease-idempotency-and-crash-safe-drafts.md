# 0002. Per-message leases and Gmail-side draft reconciliation

- **Status:** Accepted
- **Date:** 2026-11-26 (carried over from the earlier production spec, where it fixed an infinite-draft loop)

## Context

The same Gmail message can reach the pipeline more than once: overlapping sync passes, a push notification during a poll, a second worker process, or a retry after a crash. Creating a Gmail draft and recording it in the database are two systems with no shared transaction. Before this design, a failure between the two made the worker draft the same email again on every pass.

## Decision

1. **Tenant lease.** A sync pass first claims the inbox for 90 seconds (`claimTenantSync`), so only one process syncs a given inbox at a time.
2. **Message lease.** `acquireMessageLock(userId, messageId)` inserts or takes over a row in `processed_messages` in a single SQL statement: a new message gets a 5-minute lease; a `failed` message, or one whose lease expired while `processing`, can be re-leased up to 3 times; a `completed` message is never processed again. It returns `{ acquired, existingDraftId, retryCount }`.
3. **Record the draft id as soon as it exists** (`recordMessageDraftCreated`).
4. **Reconcile before creating.** On a retry, `findExistingDraftForThread` asks Gmail for a draft an earlier attempt already made (the recorded id via `drafts.get`, otherwise `drafts.list` matched on the thread) and adopts it instead of creating a second one. Drafts tracked for other messages in the same thread are never adopted.
5. **Commit last.** `UNREAD` is stripped and the lease marked `completed` only after the action finished. On an error the lease is marked `failed` and `UNREAD` stays, so a later pass retries the message. The sync loop's `historyId` only moves past messages that settled.

## Consequences

- A crash between `drafts.create` and the final commit no longer produces a second draft: the retry adopts the first one. `agents/gmail-worker/__tests__/crashRecovery.test.js` covers the crash points around `drafts.create`; the store contract suite checks the lease rules against both `MemoryStore` and `PgStore`.
- Shutdown can stop after the in-flight message and rely on the lease for anything cut off.
- A message that fails 4 times stops being retried and needs a look at the logs.
- Gmail is the source of truth for whether a draft exists; the extra `drafts.get`/`drafts.list` call happens only on retries.
