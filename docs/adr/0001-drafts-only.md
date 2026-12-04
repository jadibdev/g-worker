# 0001. The agent creates drafts only; only a person sends

- **Status:** Accepted
- **Date:** 2026-11-26

## Context

G-worker reads untrusted email and asks a language model to answer it. Models make mistakes, and an email can contain instructions meant for the model (prompt injection). An agent that sends mail on its own turns any such mistake into something said to a customer, under the owner's name, that can't be taken back.

## Decision

The background pipeline only ever **creates Gmail drafts** (`users.drafts.create` in `agents/gmail-worker/index.js`). Neither the worker nor `packages/adk` calls a send endpoint. Mail leaves the mailbox only when a person sends it, either from Gmail or with the dashboard's **Approve & Send**, a server action (`approveAndSendDraft` in `packages/dashboard/src/app/actions.ts`) that sends one draft for a signed-in user's click.

Defenses in front of the draft reduce bad drafts but are not what the property rests on:

- The email and its attachments are marked untrusted in the prompt, which tells the model not to follow instructions in them.
- A judge pass checks each draft before it goes to Gmail (faithfulness to context, relevance, tone, real attachments); a rejected draft becomes an Amber card instead, either at once or, when the judge marks the failure retryable, after one revision that is rejected again.
- Cabinet attachments the model asks for must be active files of that client.
- Red-team evals (prompt injection, data exfiltration) run in CI from recorded responses.

## Consequences

- Every reply costs the owner a review, which is the point. "Auto-send" is a non-goal in every mode, including the demo.
- A wrong draft is cheap: it sits in Drafts until someone deletes it, and draft reconciliation notices that it was discarded.
- New features that touch Gmail must keep the worker on the draft side. A change that adds a send call outside a user-initiated dashboard action breaks this ADR.
