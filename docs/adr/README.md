# Architecture decision records

Short records of the decisions that shape G-worker: the context, what was decided, and what it costs. Format: [Michael Nygard's ADR template](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions).

| # | Decision | Status |
|---|---|---|
| [0001](0001-drafts-only.md) | The agent creates drafts only; only a person sends | Accepted |
| [0002](0002-lease-idempotency-and-crash-safe-drafts.md) | Per-message leases and Gmail-side draft reconciliation | Accepted |
| [0003](0003-byok-provider-registry.md) | Bring-your-own-key provider registry on the Vercel AI SDK, two model tiers | Accepted |
| [0004](0004-polling-over-push.md) | Poll Gmail by default; Pub/Sub push is optional | Accepted |
| [0005](0005-postgres-via-drizzle.md) | Plain Postgres through Drizzle and postgres.js | Accepted |
| [0006](0006-demo-via-data-source-seam.md) | Public demo through a dashboard data-source seam | Accepted |
