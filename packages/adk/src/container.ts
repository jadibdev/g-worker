import type { AppConfig } from './config.ts';
import type { AIClient, LegacyAIMethods } from './types/ai.ts';
import type { CabinetFiles } from './types/blob.ts';
import type { TransitionalStore } from './types/store.ts';
import { GeminiClient } from './ai/geminiClient.js';
import { CabinetStore } from './store/cabinetStore.js';
import { ClientStore } from './store/clientStore.js';

type AsyncMethods<T> = { [K in keyof T]: (...args: never[]) => Promise<unknown> };

/**
 * Everything the pipeline needs that talks to the outside world. Built once per
 * process by `createServices` and passed down as arguments.
 */
export interface Services {
  readonly config: AppConfig;
  /** P2 swaps `ClientStore` (Firestore) for `PgStore` and narrows this to `Store`. */
  readonly store: TransitionalStore;
  /** P3 re-implements `CabinetFiles` on top of a `BlobStore` driver (GCS goes away). */
  readonly cabinet: CabinetFiles;
  /**
   * P4 swaps `GeminiClient` (Vertex) for the AI SDK client. Built on first
   * access, as before this refactor, so a process that never calls the model
   * doesn't need Vertex configured.
   */
  readonly ai: AIClient & LegacyAIMethods;
}

/**
 * The composition root (spec §5.1). This is the only place that picks
 * implementations: P2–P4 change this function, not the call sites.
 *
 * For now it returns the existing Firestore / GCS / Vertex implementations.
 */
export function createServices(config: AppConfig): Services {
  const gcp = config.legacyGcp;

  // ClientStore is plain JS, and its Firestore reads come back as untyped
  // `DocumentData`. `satisfies` still checks that every method exists and is
  // async; the payload shapes are asserted. PgStore (P2) is checked in full.
  const store = new ClientStore({
    projectId: gcp?.projectId,
    keyFilename: gcp?.credentialsFile,
  }) satisfies AsyncMethods<TransitionalStore> as unknown as TransitionalStore;

  const cabinet: CabinetFiles = new CabinetStore({
    projectId: gcp?.projectId,
    keyFilename: gcp?.credentialsFile,
    bucketName: gcp?.cabinetBucket,
  });

  let ai: (AIClient & LegacyAIMethods) | undefined;

  return {
    config,
    store,
    cabinet,
    get ai() {
      ai ??= new GeminiClient({ projectId: gcp?.projectId, location: gcp?.location });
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
