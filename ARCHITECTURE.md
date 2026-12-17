# Architecture

This is the map of the code as it is today. The reasons behind the main choices are in [`docs/adr/`](docs/adr/).

## Processes

```mermaid
flowchart TB
  subgraph web["web: packages/dashboard (Next.js)"]
    Auth["/api/auth/google, /api/auth/callback<br/>sign-in + Gmail consent"]
    Actions["server actions<br/>approve & send, Amber answers, Cabinet, settings"]
    WebHealth["/api/health"]
  end
  subgraph worker["worker: agents/gmail-worker (Node)"]
    Sched["sync scheduler<br/>every SYNC_INTERVAL_SECONDS"]
    Sync["syncTenant<br/>history.list or inbox scan"]
    PE["processEmail<br/>triage → context → draft → judge → action"]
    HTTP["/health · /scan-onboarding · /scan · /webhook (push mode)"]
  end
  subgraph adk["packages/adk (library)"]
    Config["loadConfig (zod)"]
    Services["createServices: store, cabinet, ai"]
  end
  PG[("Postgres")]
  Blob[("Blob store")]
  Gmail["Gmail API"]
  LLM["Model provider"]

  Auth -- "POST /scan-onboarding (WORKER_API_KEY)" --> HTTP
  Sched --> Sync --> PE
  web --> adk
  worker --> adk
  Services --> PG
  Services --> Blob
  Services --> LLM
  PE --> Gmail
  Actions --> Gmail
```

- **`packages/adk`** holds the domain code and has no web framework dependency. New code is TypeScript run without a build step: Next compiles it for the dashboard (`transpilePackages`), vitest compiles it for tests, and the worker runs it on Node's built-in type stripping. So `.ts` files use erasable syntax only.
- **The worker** is a long-running process: the sync loop, the pipeline, draft reconciliation, the onboarding scan, and optional Gmail push.
- **The dashboard** handles sign-in and Gmail consent, shows the activity feed, and runs the actions a person triggers (Approve & Send, answering an Amber card, Cabinet uploads, settings). Long work such as the onboarding inbox scan is handed to the worker. On Vercel without a `WORKER_URL` there is none, so the first Scan & draft call runs that scan (`lib/scanBatch.js`) before any email is processed.

## Composition root and configuration

Each process builds its services once: `createLazyServices(() => createServices(loadConfig()))` (`packages/adk/src/container.ts`). `loadConfig` (`packages/adk/src/config.ts`) validates the environment with zod and throws one `ConfigError` that lists every problem. The worker forces it at startup, so a bad `.env` stops the process; the dashboard builds lazily (so `next build` needs no env), and its `/api/health` forces it, so the container reports unhealthy instead.

`createServices` returns:

| Service | Implementation |
|---|---|
| `store` | `PgStore` on Drizzle + postgres.js (`MemoryStore` in tests; both pass the same contract suite) |
| `cabinet` | `BlobCabinet` over `LocalBlobStore` (path-traversal-safe keys), `S3BlobStore` (any S3-compatible service) or `PostgresBlobStore` (the `blobs` table; size caps in hosted mode), picked by `BLOB_DRIVER` |
| `ai` | `AISdkClient` on the Vercel AI SDK for the configured provider, built on first use |

Gmail refresh tokens are encrypted with AES-256-GCM under `TOKEN_ENCRYPTION_KEY` before they reach the `client_credentials` table (`src/utils/tokenCrypto.ts`), and the dashboard strips them from anything sent to the browser (`src/lib/sanitizeClient.ts`).

## Data

Postgres schema (`packages/adk/src/db/schema.ts`, migrations in `src/db/migrations/`, applied by `npm run db:migrate -w @g-worker/adk` or the compose `migrate` service):

| Table | Holds |
|---|---|
| `clients` | One row per connected Gmail account: settings, business context, rules, sync state (`history_id`, sync lease, watch expiry), analytics |
| `client_credentials` | The encrypted refresh token |
| `activities` | The feed: drafts, Amber cards, sent drafts and the dashboard's own entries; drafts and Amber cards carry the pipeline `trace` (JSONB). Ignored mail gets no row |
| `processed_messages` | The per-message lease and outcome (idempotency) |
| `pending_drafts` | Drafts created and not yet sent or discarded, for reconciliation |
| `cabinet_files` | Cabinet file registry; the bytes live in the blob store |
| `contacts` | Known correspondents |
| `blobs` | File bytes, when `BLOB_DRIVER=postgres` |

Blob keys: `${userId}/${storageName}` for Cabinet files and `${userId}/inbound/${messageId}/${file}` for inbound attachments. Hosted (`ENFORCE_EMAIL_ALLOWANCE`) stores no inbound attachments, and removing or replacing a Cabinet file deletes it.

## The sync loop

`agents/gmail-worker/lib/syncScheduler.js` runs a pass every `SYNC_INTERVAL_SECONDS`. For each active client, `syncTenant` (`lib/tenantSync.js`):

1. Claims a 90-second tenant lease (`claimTenantSync`), so two worker processes never sync the same inbox at once.
2. Lists message ids added since the stored `historyId` with `history.list`, or scans the unread inbox when there is no usable `historyId`.
3. Runs `processEmail` for each message.
4. Moves `historyId` forward only past messages that settled, so a failed message is seen again on the next pass.
5. Reconciles pending drafts: a draft that disappeared from Gmail was either sent (the thread has a SENT message) or discarded.

When `GMAIL_PUBSUB_TOPIC` is set, a verified `POST /webhook` triggers the same per-tenant sync at once, and Gmail watches are renewed every 6 hours. Polling keeps running as the safety net ([ADR 0004](docs/adr/0004-polling-over-push.md)).

A client left in the `scanning` onboarding state by a crashed process gets its inbox scan restarted on the next pass.

## The pipeline (`processEmail`)

1. **Gate.** Skip mail from the account itself and messages that already have an activity. Then take the **message lease** (`acquireMessageLock`): a row in `processed_messages` with a 5-minute lease and at most 3 retries. A message another process holds, or one already completed, is skipped ([ADR 0002](docs/adr/0002-lease-idempotency-and-crash-safe-drafts.md)).
2. **Triage** (fast model): category, whether it needs a reply, priority, and the sender's intent. Mail that needs no reply stops here with the `ignore` action: no activity is written.
3. **Context**: the prompt is assembled from the business context, learned rules, Cabinet file descriptions and parsed inbound attachments (PDFs through `pdf-parse`; OCR with the fast model when the provider accepts files). The email and its attachments are marked as untrusted input, and the prompt's safety rules tell the model not to follow instructions in them (`src/context/promptAssembler.js`).
4. **Draft** (smart model): the reply plus the model's confidence and whether the context covered the request. Attachment ids the model names are checked against the client's active Cabinet files; if any is unknown or missing, the email becomes an Amber card instead of a draft. `decideAction` then picks the action: a `SPAM` or `NEWSLETTER` category is ignored, a confident draft (`HIGH` confidence or requirements met) goes on to the judge, and anything else becomes an Amber card without being judged.
5. **Judge** (smart model) checks the draft against a rubric: faithfulness to the context, relevance, professional tone (ignoring any sender request to change it) and attachments that actually exist. If the judge rejects the draft and marks the failure `retryable`, the draft is rewritten once with the judge's critique added to the prompt and judged again; if the revision is rejected too, the email becomes an Amber card. A rejection not marked `retryable` goes straight to an Amber card, with no revision.
6. **Action**: `draft` creates a Gmail draft (after checking Gmail for one an earlier crashed attempt already made), `amber` records a card asking for the missing context, and `ignore` writes nothing: no activity and no draft.
7. **Commit**: strip `UNREAD` and mark the lease completed only after the action finished. On an error the lease is marked failed and `UNREAD` stays, so a later pass retries it.

Every run records a `PipelineTrace` (`lib/pipelineTrace.js`) with the models used, each step's timing and output, and the final decision with its reason. Raw prompts and email bodies are left out. The trace is stored on the draft's or Amber card's activity; for ignored mail it exists only in `processEmail`'s return value (`{ status, action, trace }`), and the only stored record of the message is its `completed` row in `processed_messages`.

## AI client

`packages/adk/src/ai/` wraps the AI SDK behind task methods (`triageEmail`, `draftEmailWithContext`, `evaluateDraft`, `inferBusinessContext`, `generalizeRule`, `ocrDocument`) so no other code imports a provider SDK. Two tiers: `AI_MODEL_FAST` and `AI_MODEL_SMART`, plus an optional `AI_MODEL_FALLBACK` tried once on retryable provider errors only (`isRetryableProviderError`: 404, 408, 429, 5xx and network errors; schema or safety failures never fall back). Structured output is validated against zod schemas. See [ADR 0003](docs/adr/0003-byok-provider-registry.md).

## Testing

- **Unit and integration tests** with vitest in each workspace. `__tests__/crashRecovery.test.js` in the worker covers the crash points around `drafts.create`.
- **Store contract suite** (`packages/adk/__tests__/store.contract.test.ts`) runs against `MemoryStore` always and against `PgStore` when `TEST_DATABASE_URL` is set (CI does).
- **Evals** (`agents/gmail-worker/evals/`): 18 cases, including red-team prompt-injection and data-exfiltration attempts. `evals:smoke` replays recorded responses from `cache.json`, so it needs no key; `evals:record` re-records them against a real model.
- **Compose smoke test** in CI: build both images, boot, migrate, and check `/health` and `/api/health`.
