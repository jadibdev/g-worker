# 0006. Public demo through a dashboard data-source seam

- **Status:** Accepted (seam in P7; demo mode in P8, see [docs/DEMO.md](../DEMO.md))
- **Date:** 2026-11-26

## Context

People evaluating the project (including hiring teams) won't set up a Google OAuth client to see it work. A public demo must need no login and no API key, cost nothing to run, and show the real product rather than a mock-up. The dashboard pages call server actions directly and poll them, so there's no place to substitute data today.

## Decision

- Introduce a `DashboardDataSource` interface and a `useDashboardData()` hook in the dashboard:
  - `ServerDataSource` wraps today's server actions, with visibility-aware polling.
  - `DemoDataSource` is seeded from a recorded fixture file and keeps every change in the visitor's `localStorage`, with a Reset.
- Build the same dashboard with `DEMO_MODE=1` as its own deployment. In demo mode, server actions and OAuth routes refuse to run, and no database URL or keys exist.
- The fixtures come from running the **real pipeline** once, with a real model, over about six scripted emails for a fictional company (`MemoryStore` plus a fake Gmail), including each pipeline trace. The demo labels itself with the model and date of that recording.

## Consequences

- The demo shows real model output and real traces, at the cost of re-recording when prompts change (a few cents).
- The seam also gives the dashboard one place for polling behavior and a clean boundary for tests.
- Interactions in the demo (Approve & Send, answering Amber cards, Cabinet changes) are simulated in the browser; nothing reaches Gmail. Drafts-only (ADR 0001) holds trivially.
- Until the demo is deployed, the README keeps placeholders for the demo link and GIF.
