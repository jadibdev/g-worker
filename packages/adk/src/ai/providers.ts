import type { LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

/**
 * BYOK provider factory (spec §4, §5.5). The only module that imports provider
 * SDKs. Keys and URLs are passed in; nothing here reads `process.env`, so the
 * same code can run in a browser with a user-supplied key.
 */

export type ProviderName = 'google' | 'openai' | 'anthropic' | 'openai-compatible';

export interface ProviderSettings {
  provider: ProviderName;
  apiKey?: string;
  /** Required for `openai-compatible` (e.g. `http://localhost:11434/v1` for Ollama); optional override otherwise. */
  baseUrl?: string;
  /** Custom fetch (tests, proxies, browser shims). */
  fetch?: typeof globalThis.fetch;
}

/** Returns a function that builds a language model for a model id on the configured provider. */
export function createModelFactory(settings: ProviderSettings): (modelId: string) => LanguageModel {
  const { provider, apiKey, baseUrl, fetch } = settings;

  switch (provider) {
    case 'google': {
      const google = createGoogle({ apiKey, baseURL: baseUrl, fetch });
      return (id) => google(id);
    }
    case 'openai': {
      const openai = createOpenAI({ apiKey, baseURL: baseUrl, fetch });
      return (id) => openai(id);
    }
    case 'anthropic': {
      const anthropic = createAnthropic({ apiKey, baseURL: baseUrl, fetch });
      return (id) => anthropic(id);
    }
    case 'openai-compatible': {
      if (!baseUrl) throw new Error('AI_BASE_URL is required when AI_PROVIDER=openai-compatible');
      const compatible = createOpenAICompatible({
        name: 'openai-compatible',
        baseURL: baseUrl,
        apiKey,
        fetch,
        // Ollama, vLLM and LM Studio accept `response_format: json_schema`;
        // without this the schema is not sent at all.
        supportsStructuredOutputs: true,
      });
      return (id) => compatible.chatModel(id);
    }
    default: {
      const unknown: never = provider;
      throw new Error(`Unknown AI provider: ${String(unknown)}`);
    }
  }
}

/**
 * Whether the provider's models accept PDF/image file parts (needed by OCR).
 * The AI SDK has no runtime capability API, so this is decided per provider:
 * Google, OpenAI and Anthropic chat models take PDFs and images; generic
 * OpenAI-compatible servers (Ollama etc.) generally don't, so OCR is off there
 * unless the caller overrides it.
 */
export function providerSupportsFileInput(provider: ProviderName): boolean {
  return provider !== 'openai-compatible';
}

/**
 * Provider options applied to every structured call. OpenAI's strict JSON
 * schema mode requires every property to be required, which would change the
 * schemas' optional fields; non-strict json_schema keeps them as they are, and
 * the AI SDK still validates the result against the zod schema.
 */
export const structuredProviderOptions = {
  openai: { strictJsonSchema: false },
  openaiCompatible: { strictJsonSchema: false },
} as const;
