# Self-hosting G-worker

This guide takes you from a fresh clone to a running instance that drafts replies in your Gmail. The reference deployment is `docker compose` on one machine or a small VPS. Budget about 15 minutes, most of it in the Google Cloud console.

Each instance is single-owner by design: **you** create the Google OAuth client, **you** hold the model key, and the database lives on your machine. No third party sees your mail or your tokens. Several people can share one instance (`ALLOWED_EMAILS` takes a list), but one person is the default.

**Contents:** [1. Google OAuth client](#1-google-oauth-client) · [2. Who can sign in](#2-who-can-sign-in-allowed_emails) · [3. Models](#3-models-bring-your-own-key) · [4. Storage](#4-storage) · [5. Polling or push](#5-gmail-sync-polling-default-or-pubsub-push) · [6. Run it](#6-run-it) · [7. Operating it](#7-operating-it)

---

## 1. Google OAuth client

G-worker signs you in and gets Gmail access in one OAuth flow, so you need your own OAuth client.

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (or reuse one).
2. **Enable the Gmail API** for the project (APIs & Services → Library → Gmail API). Sign-in reads your address from the Gmail profile, so this is needed even before the first draft.
3. **Configure the OAuth consent screen** (shown as *Google Auth Platform* in newer versions of the console):
   - **User type / audience:** *Internal* if your Gmail account is in a Google Workspace organization you administer; otherwise *External*.
   - App name and support email: anything you like.
   - **Scopes:** G-worker requests exactly two: `https://www.googleapis.com/auth/gmail.modify` and `https://www.googleapis.com/auth/gmail.compose` (`packages/adk/src/auth/oauthClient.js`).
   - For an *External* app in *Testing* status, add your Gmail address under **Test users**.
4. **Create an OAuth client ID** of type **Web application**, with this authorized redirect URI:

   ```
   ${APP_URL}/api/auth/callback
   ```

   For the default `APP_URL=http://localhost:3000` that's `http://localhost:3000/api/auth/callback`. The URI must match exactly (scheme, host, port, no trailing slash). G-worker derives it from `APP_URL`; there is no separate redirect variable.
5. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### The 7-day refresh-token expiry (consent screen in "Testing")

The flow asks for offline access, so Google returns a refresh token that the worker uses to read mail and create drafts while you're away. For an *External* app whose publishing status is **Testing**, Google issues refresh tokens that **expire after 7 days** when the app requests Gmail scopes. Then the worker can no longer reach your inbox, and you have to sign in again.

Workarounds:

- **Google Workspace:** choose the *Internal* user type. Internal apps are limited to your organization's users, and the Testing-status limit doesn't apply to them.
- **Personal Gmail (`@gmail.com`):** set the publishing status to **In production** without submitting the app for verification. Google then shows an "unverified app" warning on the consent screen, which you click through for your own account; unverified apps are also capped at a small number of users, which is fine for a personal instance. Don't use this route to sign in people you don't know: `gmail.modify` is a restricted scope, and a public app using it needs Google's verification and a security assessment.
- **Stay in Testing** and sign in again every week. That works for a trial, but drafting stops silently when the token expires.

> **Check Google's current rules before you rely on these.** This section reflects the project's design notes; Google's pages could not be fetched when this guide was written (the build environment blocks Google's documentation hosts), so the exact wording, limits and scope classifications above were **not re-verified** for this version. The authoritative sources:
> - Refresh token expiration: <https://developers.google.com/identity/protocols/oauth2#expiration>
> - Publishing status (Testing vs In production) and user types: <https://support.google.com/cloud/answer/10311615>
> - Unverified apps: <https://support.google.com/cloud/answer/7454865>
> - Gmail API scopes and their classification: <https://developers.google.com/workspace/gmail/api/auth/scopes>

## 2. Who can sign in (`ALLOWED_EMAILS`)

`ALLOWED_EMAILS` is a required, comma-separated list. The OAuth callback rejects any Google account not on it (case and surrounding spaces don't matter), before anything is stored. It's required because a reachable instance without it would let any Gmail user connect and spend your model key.

```ini
ALLOWED_EMAILS=you@gmail.com
ALLOWED_EMAILS=you@gmail.com,colleague@example.com
```

The hosted trial sets `OPEN_SIGNUP=1` instead: any Google account that completes sign-in gets an account, and `ALLOWED_EMAILS` is ignored. It refuses to start unless `ENFORCE_EMAIL_ALLOWANCE=1` is also set, so every account is capped. It also needs `USAGE_FINGERPRINT_KEY` (32+ random characters). Don't set it on your own instance.

Sessions are HMAC-signed cookies (`SESSION_SECRET`) that carry an expiry. Gmail refresh tokens are encrypted at rest with AES-256-GCM under `TOKEN_ENCRYPTION_KEY` and are never sent to the browser. Keep both secrets out of version control; changing `TOKEN_ENCRYPTION_KEY` makes stored tokens unreadable, so every account has to sign in again.

## 3. Models (bring your own key)

Pick a provider with `AI_PROVIDER` and two models:

- `AI_MODEL_FAST`: triage, rule generalization, context inference, OCR of scanned PDFs.
- `AI_MODEL_SMART`: drafting and judging the draft.
- `AI_MODEL_FALLBACK` (optional): tried once when a call fails with a retryable provider error (404, 408, 429, 5xx, network). Schema and safety failures never fall back.

| `AI_PROVIDER` | `AI_API_KEY` | `AI_BASE_URL` | Notes |
|---|---|---|---|
| `google` | Gemini API key (Google AI Studio) | — | |
| `openai` | OpenAI API key | — | |
| `anthropic` | Anthropic API key | — | |
| `openai-compatible` | Optional | **Required** | Ollama, vLLM, LM Studio, Groq, OpenRouter, Together, … |

Use the model IDs your provider lists today. Every call asks for structured JSON output that is validated against a schema, so pick models that support structured output (JSON schema); small local models often don't, and then their results fall back to safe defaults (no draft).

### Fully local with Ollama

```ini
AI_PROVIDER=openai-compatible
AI_BASE_URL=http://host.docker.internal:11434/v1   # Ollama on the host, seen from the compose containers
AI_API_KEY=                                        # Ollama needs none
AI_MODEL_FAST=<a model you have pulled>
AI_MODEL_SMART=<a larger model you have pulled>
```

`docker-compose.yml` maps `host.docker.internal` to the host on Linux too. Make sure Ollama listens on an address the containers can reach (by default it binds to `127.0.0.1` only; set `OLLAMA_HOST=0.0.0.0` for the Ollama server). Outside compose, use `http://localhost:11434/v1`.

With `openai-compatible`, OCR of scanned PDFs is turned off (G-worker assumes generic servers can't take file inputs), so only the text `pdf-parse` extracts from attachments is used.

How well a model drafts and resists prompt injection varies a lot. The eval suite (`npm run evals:record -w gmail-worker` with your config) shows how yours does before you connect a real inbox.

## 4. Storage

Cabinet files and inbound attachments go to a blob store:

- `BLOB_DRIVER=local` (default): files under `BLOB_LOCAL_DIR`. Compose puts them on the named volume `blobs`, mounted at `/data/blobs` in both the web and the worker container.
- `BLOB_DRIVER=postgres`: files in the app's own database, for hosts with no disk and no object store (Vercel). With `ENFORCE_EMAIL_ALLOWANCE` on, uploads are capped at 4 MB per file, 25 MB per account and 500 MB in total.
- `BLOB_DRIVER=s3`: any S3-compatible service (AWS S3, Cloudflare R2, MinIO, Supabase Storage). `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` are required; set `S3_ENDPOINT` for anything but AWS, and `S3_REGION` if your provider wants one.

The database is plain Postgres. Compose runs `postgres:17` with its data on the `pgdata` volume. To use a hosted Postgres (Neon, Supabase, …) instead, point `DATABASE_URL` at it and remove the `postgres` service and the `DATABASE_URL` override in `docker-compose.yml`.

## 5. Gmail sync: polling (default) or Pub/Sub push

**Polling** needs no setup. Every `SYNC_INTERVAL_SECONDS` (default 60) the worker asks Gmail what changed since its last pass (`history.list`). A new email is usually drafted within a minute or two, including model time.

**Push** (optional) makes the worker react within seconds, at the cost of a Google Cloud Pub/Sub topic and a public HTTPS endpoint. Polling keeps running as a safety net, so a missed notification only delays a message until the next pass.

To enable it:

1. Create a Pub/Sub topic in your Google Cloud project and allow Gmail to publish to it (Gmail's push guide: <https://developers.google.com/workspace/gmail/api/guides/push>).
2. Expose the worker's `POST /webhook` over HTTPS (compose publishes the worker on `127.0.0.1:8080`; put a reverse proxy in front of it).
3. Create a **push** subscription to that URL with **authentication enabled**: pick a service account, and set the audience (by default the endpoint URL).
4. Set in `.env`:

   ```ini
   GMAIL_PUBSUB_TOPIC=projects/<project>/topics/<topic>
   PUBSUB_PUSH_SA_EMAIL=<the subscription's service account email>
   WEBHOOK_AUDIENCE=<the subscription's audience>
   ```

The webhook rejects any request whose OIDC token isn't Google-signed for exactly that audience and service account. With push on, the dashboard registers a Gmail watch when you sign in, and the worker renews watches every 6 hours.

## 6. Run it

```bash
cp .env.example .env    # fill in sections 1–4
docker compose up -d --build
docker compose ps       # web and worker should turn "healthy"; migrate exits 0
```

Then open `APP_URL`, sign in with an allowed account, and grant Gmail access. The worker starts an onboarding scan of your inbox (to learn your business context), then drafts replies to new mail. Drafts appear in Gmail's Drafts folder and in the dashboard.

`WORKER_API_KEY` lets the dashboard start that onboarding scan right after sign-in. If you leave it empty, the worker's next sync pass starts it instead.

### HTTPS and cookies

The images run with `NODE_ENV=production`, so the session and OAuth-state cookies are marked `Secure`. Chrome and Firefox accept those over plain `http://localhost`; Safari may not. On anything other than localhost, serve the dashboard over HTTPS (a reverse proxy such as Caddy or nginx in front of port 3000), set `APP_URL` to the `https://` URL, and update the redirect URI in the Google console to match.

## 7. Operating it

- **Logs:** `docker compose logs -f worker web`. A bad `.env` stops the worker at boot with every problem listed; the dashboard's `/api/health` answers 503 and logs the same list.
- **Health:** `curl localhost:8080/health` (worker), `curl localhost:3000/api/health` (dashboard).
- **Upgrades:** `git pull && docker compose up -d --build`. The `migrate` service applies new migrations before the apps start.
- **Stopping:** `docker compose stop` lets the worker finish the email it's on (it waits up to 90 seconds). Anything cut off is retried on the next start: the message lease expires and the worker checks Gmail for a draft it already made before creating one.
- **Backups:** the `pgdata` and `blobs` volumes hold everything; for example `docker compose exec postgres pg_dump -U gworker gworker > backup.sql`, plus a copy of the `blobs` volume.
- **Disconnecting:** revoke G-worker's access at <https://myaccount.google.com/permissions> as well as in the dashboard.

### Other hosts

The worker must run continuously (it polls on a timer), so it needs an always-on host: a VPS, or a container platform such as Fly.io, Railway or Render, using `agents/gmail-worker/Dockerfile`. The dashboard can run from `packages/dashboard/Dockerfile` or on a Next.js host. Both need the same `.env` values and a shared blob store, which means `BLOB_DRIVER=s3` when they run on different machines. Run the migrations once per release with `npm run db:migrate -w @g-worker/adk` (or the worker image with `node --experimental-strip-types packages/adk/src/db/migrate.ts`). Only the compose path is tested in CI.
