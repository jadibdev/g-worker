/**
 * Entry point for `@plaintextops/adk/services`: config, the composition root
 * and the typed service interfaces.
 *
 * Kept apart from the main `index.js` entry so plain-JS consumers of the main
 * entry (evals, one-off scripts) still run on Node without TypeScript support.
 */
export { loadConfig, ConfigError } from './config.ts';
export type { AppConfig, AIProvider } from './config.ts';
export { createServices, createLazyServices } from './container.ts';
export type { Services, LazyServices } from './container.ts';
export {
  BlobCabinet,
  createBlobStore,
  InvalidBlobKeyError,
  LocalBlobStore,
  S3BlobStore,
} from './blob/index.ts';
export type { S3BlobStoreOptions } from './blob/index.ts';
export type * from './types/index.ts';
export { PgStore } from './store/pgStore.ts';
export { MemoryStore } from './store/memoryStore.ts';
export { createDb } from './db/client.ts';
export type { Db, DbHandle } from './db/client.ts';
