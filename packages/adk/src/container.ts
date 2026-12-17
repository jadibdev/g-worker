import type { AppConfig } from './config.ts';
import type { AIClient } from './types/ai.ts';
import type { CabinetFiles } from './types/blob.ts';
import type { TransitionalStore } from './types/store.ts';
import { BlobCabinet, createBlobStore, HOSTED_BLOB_LIMITS } from './blob/index.ts';
import { createAIClient } from './ai/aiClient.ts';
import { createDb } from './db/client.ts';
import { PgStore } from './store/pgStore.ts';

/**
 * Everything the pipeline needs that talks to the outside world. Built once per
 * process by `createServices` and passed down as arguments.
 */
export interface Services {
  readonly config: AppConfig;
  /** `PgStore`. Narrows to `Store` once P5/P6 migrate the last legacy callers. */
  readonly store: TransitionalStore;
  /** Cabinet files on the `BlobStore` driver picked by `BLOB_DRIVER` (local disk, S3 or Postgres). */
  readonly cabinet: CabinetFiles;
  /**
   * The AI SDK client for the configured BYOK provider (spec §5.5). Built on
   * first access, so a process that never calls the model doesn't build
   * provider clients (or log the OCR capability check).
   */
  readonly ai: AIClient;
}

/**
 * The composition root (spec §5.1). This is the only place that picks
 * implementations: P2–P4 change this function, not the call sites.
 *
 * Postgres (`PgStore`), the blob-backed Cabinet, and the BYOK AI SDK client
 * built from `config.ai`.
 */
export function createServices(config: AppConfig): Services {
  // postgres.js connects lazily, on the first query.
  const db = createDb(config.databaseUrl);
  const store = new PgStore(db, { tokenKey: config.tokenEncryptionKey });

  const limits = config.allowance.enforce ? HOSTED_BLOB_LIMITS : undefined;
  const cabinet: CabinetFiles = new BlobCabinet(createBlobStore(config.blob, db, limits));

  let ai: AIClient | undefined;

  return {
    config,
    store,
    cabinet,
    get ai() {
      ai ??= createAIClient(config.ai);
      return ai;
    },
  };
}

export interface LazyServices extends Services {
  /** Builds the services now (if not yet built) and returns them. */
  getServices(): Services;
  /**
   * Replaces the instance the proxies forward to, e.g. with in-memory fakes in
   * tests that reach module-level services through an entry point.
   */
  setServices(instance: Services): void;
}

/**
 * Wraps a services factory so nothing is built (and no config is read) until a
 * service is first used. Entry points that are imported by tests or by
 * `next build` use this instead of calling `createServices` at import time;
 * `getServices()` forces construction, e.g. to fail fast at startup.
 *
 * `services.store.x()` works on the returned object exactly as on the real
 * `Services`: each property is a proxy that forwards to the instance.
 */
export function createLazyServices(factory: () => Services): LazyServices {
  let instance: Services | undefined;
  const getServices = (): Services => (instance ??= factory());

  const lazy = <K extends keyof Services>(key: K): Services[K] =>
    new Proxy({} as object, {
      get(_target, prop) {
        const service = getServices()[key] as object;
        const value: unknown = Reflect.get(service, prop, service);
        return typeof value === 'function' ? value.bind(service) : value;
      },
      has(_target, prop) {
        return Reflect.has(getServices()[key] as object, prop);
      },
    }) as Services[K];

  return {
    getServices,
    setServices(next: Services) {
      instance = next;
    },
    get config() {
      return getServices().config;
    },
    store: lazy('store'),
    cabinet: lazy('cabinet'),
    ai: lazy('ai'),
  };
}
