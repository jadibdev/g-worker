# 0003. Bring-your-own-key provider registry, two model tiers

- **Status:** Accepted
- **Date:** 2026-11-26

## Context

The project stopped being a hosted service. The maintainer pays for no inference and holds no one's keys, so each instance brings its own model. People want different providers, including a fully local model for privacy. The old code was tied to Gemini through `@google/genai` and Vertex, routed seven operations to different models, and read keys from the environment in many places.

## Decision

- One AI client (`packages/adk/src/ai/`) on the **Vercel AI SDK**, with providers picked by `AI_PROVIDER`: `google`, `openai`, `anthropic`, or `openai-compatible` (any endpoint at `AI_BASE_URL`: Ollama, vLLM, LM Studio, Groq, OpenRouter, …). Package versions are pinned exactly.
- **Two tiers** instead of per-operation routing: `AI_MODEL_FAST` (triage, rule generalization, context inference, OCR) and `AI_MODEL_SMART` (draft, judge).
- Keys and URLs are **passed in** from the validated config (`createServices` → `createAIClient`); nothing in `src/ai/` reads `process.env`, and nothing outside it imports a provider SDK. Pipeline code calls task methods (`triageEmail`, `draftEmailWithContext`, `evaluateDraft`, …).
- Every call asks for structured output validated against a zod schema, with a safe failure result (for example "not actionable", "not cleared") when the model or the schema fails.
- One bounded fallback: `AI_MODEL_FALLBACK` is tried once, and only for retryable provider errors (404, 408, 429, 5xx, network). Schema and safety failures never fall back.
- Capability check: providers that can't take file inputs (`openai-compatible`) skip OCR and use the text `pdf-parse` extracts.

## Consequences

- Switching providers is a config change. The prompts are shared, so quality varies by model; the eval suite (`evals:record`) is how an operator checks a model, and a published compatibility matrix is planned.
- Small local models that can't produce schema-valid JSON degrade to the safe results: no draft, rather than a malformed one.
- Explicit key passing keeps a later "try it in the browser with your own key" mode possible.
- Per-operation model overrides can be added later if evals show a need.
