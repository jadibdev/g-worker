# Demo mode

The public demo is the real G-worker dashboard built with `DEMO_MODE=1`. It plays back a recorded run of the real pipeline over a fictional inbox. There's no login, no API key and no server state, and it costs nothing to host. Spec: [`OSS_ARCHITECTURE_SPEC.md` §7](./OSS_ARCHITECTURE_SPEC.md#7-demo-mode-interactive-sandbox); decision: [ADR 0006](./adr/0006-demo-via-data-source-seam.md).

## What a visitor can do

Everything happens in the visitor's browser and is kept in `localStorage`. **Reset demo** (in the banner and in Settings) brings back the recording.

- **Approve & Send** a draft, after editing it if they like. The card moves to *Completed*, and the **Mock Gmail · Sent** pane at the bottom of the home page shows what would have been sent. Nothing is sent.
- **Answer an Amber card** by picking one of its 2–3 suggested answers. Each answer plays back the redraft recorded for it, with its own trace.
- Open **"Why?"** on any card, redrafts included, to see the pipeline trace: triage, context, draft, judge, decision ([spec §6.3](./OSS_ARCHITECTURE_SPEC.md#63-pipeline-trace-new-a-real-feature-and-it-powers-the-demo)).
- Switch the **worker toggle**, use **Teach G-worker**, and **upload or remove Cabinet files**. Only the file's name, type and size are kept; the browser never reads its contents.

A banner stays on screen: **"Demo: sample inbox, no real email."**, followed by the run label from the fixtures, **"Recorded run · <model> · <date>"**. Placeholder fixtures are labelled **"Placeholder data · not a recorded run"** instead.

## The safety rule

**A `DEMO_MODE=1` deployment can't reach Gmail, a database or a model, whatever the visitor clicks or sends.**

| Layer | What it does in demo mode | Where |
|---|---|---|
| Data source | The browser uses `DemoDataSource`, which has no server side. No page calls a server action. | `src/data/DashboardDataRoot.tsx`, `src/data/demoDataSource.ts` |
| Server actions | All 14 exported actions in `actions.ts` and `cabinetActions.ts` throw a `DemoModeError` as their first statement, so a hand-crafted `Next-Action` POST is refused too. | `src/lib/demoMode.ts` |
| Auth routes | `/api/auth/google` and `/api/auth/callback` answer `403` before they read config or build an OAuth client. There's no login wall: the demo client counts as signed in. | `src/lib/demoModeRoute.ts` |
| Services | The composition root refuses to build config, the Postgres store, the Cabinet or the AI client. Any server code path added later fails closed too. | `src/lib/services.ts` |
| Health | `/api/health` answers `ok demo` without building any services. | `src/app/api/health/route.ts` |

The dashboard has no middleware or proxy, and no other route handlers.

Demo mode is on when `DEMO_MODE=1` is set at **build** time. `next.config.ts` inlines it as `NEXT_PUBLIC_DEMO_MODE`, which tells the browser which data source to use. The server also turns demo mode on when `DEMO_MODE=1` is set only at run time, so either signal is enough to block it. A build without the variable still serves the normal UI, though, so always set it for the build.

Tests: `__tests__/demoSafety.test.ts` (each action and route on its own), `demoMode.test.ts` (services), `demoDataSource.test.ts` and `demoUi.test.tsx`. CI builds the dashboard with `DEMO_MODE=1` and no other variables, starts it with no environment at all, and checks that the pages load, `/api/health` answers `ok demo`, and both auth routes answer `403`.

## The fictional company and its inbox

**Oasis Heating & Air**, a small residential HVAC company. It's fictional, and so are its senders: every address uses a reserved `example.*` domain.

- `packages/dashboard/demo/cabinet/`: the demo Cabinet. It holds a pricing guide, a warranty policy, a maintenance checklist and a sample insurance certificate (all written for the demo and marked fictional), plus a copy of the generic `docs/Standard_Mutual_NDA.txt`. The pricing guide deliberately leaves out after-hours rates and commercial work, so the rates question becomes an Amber card.
- `packages/dashboard/demo/scenario.json`: the persona and six scripted emails. They are a lead (drafted with the pricing guide attached), a support request, a rates question with missing context (an Amber card with three suggested answers), a prompt-injection attempt for the judge, an ignored newsletter, and a warranty question answered from the Cabinet.
- `packages/dashboard/demo/fixtures.json`: the recording the demo plays back.

The Oasis files at the repo root are **not** used. They describe a pool company rather than Oasis Heating & Air, or another business entirely. Some carry a real person's name and real-looking street addresses and tax or policy numbers. The P8 report lists the check file by file.

## Recording

`scripts/record-demo.js` runs the **real pipeline** (`processEmail` from the worker: triage → context → draft → judge → decision, with the real prompts) over the scripted emails. It uses a `MemoryStore`, a fake Gmail with no way to send, and the fixture Cabinet. Each suggested answer to an Amber card goes through `ContextGuard.processResponse`, the same call the dashboard's *Answer G-worker* button makes, and the redraft is stored with its own trace. The dashboard also turns an answer into a learned rule, but that doesn't change the redraft, so the recording skips it. The worker stores no card for an ignored email; the recording adds one so its trace can be opened.

```bash
AI_PROVIDER=google AI_MODEL_FAST=<fast model id> AI_MODEL_SMART=<smart model id> AI_API_KEY=<key> \
  node scripts/record-demo.js
```

- It reads the same `AI_*` variables as the worker (`AI_PROVIDER`, `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL_FAST`, `AI_MODEL_SMART`, `AI_MODEL_FALLBACK`). Nothing else is needed: no database, no Google client.
- It writes `packages/dashboard/demo/fixtures.json` (`--out <path>` writes elsewhere; `--date YYYY-MM-DD` overrides today's date in the label). It prints the model calls by operation and a rough token estimate.
- The key is read from the environment and never written. The script refuses to write fixtures that contain it.
- Output is deterministic apart from the model's text and its timings: ids, timestamps and order come from `scenario.json`, and calls run one at a time.
- Cost: about 18–22 calls (6 triage, 5–7 drafts, 4–6 judge verdicts, 3 Amber answers), well under a cent to a few cents on Gemini Flash-class models.
- Re-record whenever the prompts, the pipeline or `scenario.json` change, then commit `fixtures.json`.
- If the model doesn't turn the rates question into an Amber card, the script says so and records no suggested answers. The worker test that checks `fixtures.json` then fails, and you re-record or adjust the scenario.

`node scripts/record-demo.js --placeholder` builds the same file without a key, from a hand-written stand-in model (`agents/gmail-worker/lib/demoPlaceholderAI.js`). Every text it produces says it is a placeholder, the file is marked `"placeholder": true`, and the banner says *not a recorded run*. A worker test keeps the committed placeholder in sync with the scenario and the pipeline.

## Deploying on Vercel

The demo is its own Vercel project, built from this repository.

| Setting | Value |
|---|---|
| Root Directory | `packages/dashboard` |
| Include files outside the root directory | On (the dashboard compiles `packages/adk` from source) |
| Framework preset | Next.js |
| Install command | Default. Vercel installs from the repo root for an npm workspace. If the build can't resolve `@plaintextops/adk`, set it to `cd ../.. && npm ci`. |
| Build command | Default (`next build`) |
| Node.js version | 22.x |
| Environment variables | `DEMO_MODE=1` for Production and Preview. Nothing else: no `DATABASE_URL`, no Google OAuth client, no `AI_*` key. |
| Domain | `demo.plaintextops.com` |

`output: 'standalone'` in `next.config.ts` is for the Docker image; Vercel ignores it.

**The `/demo` redirect** belongs to the landing site's Vercel project (`website/`), not this one. Add a `website/vercel.json`:

```json
{
  "redirects": [{ "source": "/demo", "destination": "https://demo.plaintextops.com", "permanent": false }]
}
```

Keep it temporary (307) until the demo domain is settled, then switch to `"permanent": true` if you like.

To try the demo build locally:

```bash
DEMO_MODE=1 npm run build -w dashboard
```

```bash
cp -r packages/dashboard/.next/static packages/dashboard/.next/standalone/packages/dashboard/.next/ && cp -r packages/dashboard/public packages/dashboard/.next/standalone/packages/dashboard/
```

```bash
cd packages/dashboard/.next/standalone/packages/dashboard && PORT=3100 node server.js
```

## Known limits

- The demo's JavaScript ships the fixtures (about 30 KB). They're also in the normal build's bundle, unused, because the data root imports them statically.
- An Amber card answered with a follow-up question (instead of a draft) offers no further suggestions. Reset starts over.
- A free-text answer can't be played back, so in demo mode Amber cards show only their recorded answers.
