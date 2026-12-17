/**
 * Entry point for `@g-worker/adk/services`: config, the composition root
 * and the typed service interfaces.
 *
 * Kept apart from the main `index.js` entry so plain-JS consumers of the main
 * entry (evals, one-off scripts) still run on Node without TypeScript support.
 */
export { loadConfig, ConfigError, isEmailAllowed } from './config.ts';
export type { AppConfig, AIProvider } from './config.ts';
export { createServices, createLazyServices } from './container.ts';
export type { Services, LazyServices } from './container.ts';
export {
  BlobCabinet,
  createBlobStore,
  InvalidBlobKeyError,
  LocalBlobStore,
  S3BlobStore,
  PostgresBlobStore,
  BlobLimitError,
  HOSTED_BLOB_LIMITS,
} from './blob/index.ts';
export type { S3BlobStoreOptions, BlobLimits } from './blob/index.ts';
export type * from './types/index.ts';
export { PgStore } from './store/pgStore.ts';
export { MemoryStore } from './store/memoryStore.ts';
export { createDb } from './db/client.ts';
export type { Db, DbHandle } from './db/client.ts';
export { AISdkClient, createAIClient, isRetryableProviderError } from './ai/aiClient.ts';
export type { AISdkClientOptions, AIClientConfig, CreateAIClientOptions, Tier } from './ai/aiClient.ts';
export { createModelFactory, providerSupportsFileInput } from './ai/providers.ts';
export type { ProviderName, ProviderSettings } from './ai/providers.ts';
export {
  triageSchema,
  draftSchema,
  contextSchema,
  ruleSchema,
  evalSchema,
  triageZod,
  draftZod,
  contextZod,
  ruleZod,
  evalZod,
} from './ai/schemas.ts';
