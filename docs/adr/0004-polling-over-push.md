# 0004. Poll Gmail by default; Pub/Sub push is optional

- **Status:** Accepted
- **Date:** 2026-11-26

## Context

Gmail can notify an app of changes through Google Cloud Pub/Sub (`users.watch`). The hosted product used that: a topic, a push subscription, a public webhook, and a scheduler renewing watches. For someone self-hosting, that's a Pub/Sub topic, IAM grants, a public HTTPS endpoint and a service account before the first draft, and a push that gets lost (downtime, misconfiguration) silently drops mail unless something else catches it.

## Decision

- The worker **polls**. Every `SYNC_INTERVAL_SECONDS` (default 60), for each connected inbox, it claims a tenant lease and reads `history.list` from the stored `historyId`, falling back to an unread-inbox scan when there is none or it has expired.
- **Push is opt-in.** When `GMAIL_PUBSUB_TOPIC` is set, the dashboard registers a watch at sign-in, the worker renews watches every 6 hours, and `POST /webhook` triggers that tenant's sync at once. The webhook verifies the Pub/Sub OIDC token against a fixed `WEBHOOK_AUDIENCE` and `PUBSUB_PUSH_SA_EMAIL` and fails closed. Config validation refuses a topic without those two values.
- Polling keeps running in push mode as the safety net.
- The worker is a long-running process, not serverless functions, because a 60-second loop needs one.

## Consequences

- Zero extra cloud setup for the default path; the only Google Cloud pieces are the OAuth client and the Gmail API.
- Latency is up to one interval plus model time. Push brings that down to seconds for those who want it.
- Gmail API usage is one `history.list` per inbox per interval when nothing changed, which is small for one or a few inboxes.
- The worker needs an always-on host (a container, a VPS, Fly/Railway/Render), which is why compose is the reference deployment.
