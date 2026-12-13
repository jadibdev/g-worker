# G-worker (PlaintextOps)

**A self-hosted AI assistant for Gmail that writes reply drafts and never sends one without your click: Approve & Send in the dashboard, or Send in Gmail.**

G-worker watches your inbox, sorts each new email (lead, support, inquiry, internal, newsletter, spam), and for the ones that need a reply it writes a draft in the tone you pick. It uses your business context and the files you keep in its Cabinet (price lists, policies, certificates). A second model pass judges every draft before it reaches Gmail. When it doesn't know enough to answer, it doesn't guess: it puts an Amber card in the dashboard and asks you. Your answer becomes a rule it reuses.

You run it on your own machine or server, with your own Google OAuth client, your own Postgres, and your own model key: Gemini, OpenAI, Anthropic, or any OpenAI-compatible endpoint, including a local Ollama.

> **Demo:** [plaintextops.com/demo](https://plaintextops.com/demo) (currently at [gworker-demo.vercel.app](https://gworker-demo.vercel.app)): the interactive demo (sample inbox, no login, no key) is the real dashboard built with `DEMO_MODE=1`. See [docs/DEMO.md](docs/DEMO.md) for what it does, how it is recorded and how it is deployed.
>
> _GIF placeholder: the pipeline running on the sample inbox_

## The safety property: drafts only

The background worker **only creates Gmail drafts**. It never calls a send endpoint. Nothing leaves your mailbox unless you send it, either from Gmail or with the dashboard's **Approve & Send** button, which sends that one draft when you click it. See [ADR 0001](docs/adr/0001-drafts-only.md).

## How it works

```mermaid
flowchart LR
  subgraph Instance["Your instance (docker compose)"]
    Web["web<br/>Next.js dashboard<br/>packages/dashboard"]
    Worker["worker<br/>Node process<br/>agents/gmail-worker"]
    PG[("Postgres 17")]
    Blob[("Blob store<br/>local volume or S3")]
  end
  Core["packages/adk<br/>pipeline, prompts, stores, AI client"]
  Gmail["Gmail API<br/>(your OAuth client)"]
  LLM["Model provider<br/>(your key)"]

  Web --> Core
  Worker --> Core
  Core --> PG
  Core --> Blob
  Core --> Gmail
  Core --> LLM
```

Every `SYNC_INTERVAL_SECONDS` (default 60) the worker takes a short lease on each connected inbox, reads what changed since its last pass, and runs each new message through **triage → context → draft → judge → action** (draft, Amber card, or ignore). Each step is recorded in a pipeline trace, stored with the draft or Amber card in the activity feed; ignored mail leaves no entry there. See [ARCHITECTURE.md](ARCHITECTURE.md).

## Quick start (docker compose)

You need Docker with Compose v2, a Google Cloud OAuth client (about 5 minutes; see [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#1-google-oauth-client)) and a model API key (or a local Ollama).

```bash
git clone <this repo> g-worker && cd g-worker
cp .env.example .env
```

Fill in `.env`. The required values are:

| Variable | How to get it |
|---|---|
| `SESSION_SECRET` | `openssl rand -base64 48` |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -hex 32` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Your OAuth client ([guide](docs/SELF_HOSTING.md#1-google-oauth-client)) |
| `ALLOWED_EMAILS` | The Gmail address(es) allowed to sign in |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL_FAST`, `AI_MODEL_SMART` | Your model provider ([guide](docs/SELF_HOSTING.md#3-models-bring-your-own-key)) |

Then:

```bash
docker compose up -d --build
```

Compose starts Postgres, runs the database migrations once, and then starts the worker and the dashboard. Open <http://localhost:3000>, sign in with an allowed Google account, and grant Gmail access. Health checks: `curl localhost:8080/health` (worker) and `curl localhost:3000/api/health` (dashboard).

An invalid `.env` stops the worker at startup with a list of every problem, so `docker compose logs worker` is the first place to look.

## Repository layout

| Path | What |
|---|---|
| `packages/adk` | Core library (TypeScript, no build step): config, pipeline pieces, prompts, `PgStore`/`MemoryStore`, blob stores, the AI SDK client, Drizzle schema and migrations |
| `agents/gmail-worker` | The worker: sync loop, `processEmail`, crash-safe drafts, `/health`, optional `/webhook`, `/scan-onboarding`; evals in `evals/` |
| `packages/dashboard` | Next.js dashboard: Google sign-in, activity feed, Amber cards, Cabinet, settings |
| `docker-compose.yml`, `*/Dockerfile` | Reference deployment |
| `docs/` | [Self-hosting guide](docs/SELF_HOSTING.md), [architecture decisions](docs/adr/), specs |

## Development

Node 22.19 or newer.

```bash
npm ci
npm run typecheck -w @plaintextops/adk
npm test -w @plaintextops/adk          # set TEST_DATABASE_URL to also run the PgStore contract suite
npm test -w gmail-worker
npm test -w dashboard
npm run evals:smoke -w gmail-worker    # replays recorded model responses; no key needed
npm run build -w dashboard
```

CI (`.github/workflows/ci.yml`) runs all of the above, plus `docker compose build` and a compose smoke test that boots the stack and checks both health endpoints.

## Status and license

Work in progress: the project is moving from a hosted product to a self-hosted open-source one ([plan](docs/OPEN_SOURCE_PLAN.md), [spec](docs/OSS_ARCHITECTURE_SPEC.md)). The chosen license is Apache-2.0; the `LICENSE` file is added when the public repository is created.

G-worker is not affiliated with Google. Gmail is a trademark of Google LLC.
