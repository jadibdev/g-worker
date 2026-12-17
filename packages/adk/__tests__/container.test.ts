import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';

import { createServices, createLazyServices } from '../src/container.ts';
import { loadConfig } from '../src/config.ts';
import { AISdkClient } from '../src/ai/aiClient.ts';
import { PgStore } from '../src/store/pgStore.ts';
import { BlobCabinet, HOSTED_BLOB_LIMITS, LocalBlobStore, PostgresBlobStore, S3BlobStore } from '../src/blob/index.ts';

const config = loadConfig({
  // Nothing listens here: postgres.js only connects on the first query.
  DATABASE_URL: 'postgres://gworker:gworker@127.0.0.1:1/gworker',
  TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32),
  APP_URL: 'http://localhost:3000',
  SESSION_SECRET: 's'.repeat(32),
  ALLOWED_EMAILS: 'owner@example.com',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  AI_PROVIDER: 'anthropic',
  AI_API_KEY: 'cfg-key',
  AI_MODEL_FAST: 'cfg-fast',
  AI_MODEL_SMART: 'cfg-smart',
  AI_MODEL_FALLBACK: 'cfg-fallback',
  BLOB_LOCAL_DIR: './tmp-blobs',
});

describe('createServices', () => {
  it('returns the implementations, configured from config rather than process.env', () => {
    const services = createServices(config);

    expect(services.config).toBe(config);
    expect(services.store).toBeInstanceOf(PgStore);
    expect(services.cabinet).toBeInstanceOf(BlobCabinet);
    const blobs = (services.cabinet as BlobCabinet).blobs;
    expect(blobs).toBeInstanceOf(LocalBlobStore);
    expect((blobs as LocalBlobStore).root).toBe(path.resolve('./tmp-blobs'));
    expect(services.ai).toBeInstanceOf(AISdkClient);
    const ai = services.ai as any;
    expect(ai.backend).toBe('anthropic');
    expect(ai.fileInput).toBe(true);
    expect(ai.models.fast.modelId).toBe('cfg-fast');
    expect(ai.models.smart.modelId).toBe('cfg-smart');
    expect(ai.models.fallback.modelId).toBe('cfg-fallback');
    expect(ai.models.fast.provider).toMatch(/anthropic/);
  });

  it('puts the Cabinet on S3 when BLOB_DRIVER=s3', async () => {
    const services = createServices(
      loadConfig({
        DATABASE_URL: 'postgres://gworker:gworker@127.0.0.1:1/gworker',
        TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32),
        APP_URL: 'http://localhost:3000',
        SESSION_SECRET: 's'.repeat(32),
        ALLOWED_EMAILS: 'owner@example.com',
        GOOGLE_CLIENT_ID: 'id',
        GOOGLE_CLIENT_SECRET: 'secret',
              AI_API_KEY: 'cfg-key',
        AI_MODEL_FAST: 'cfg-fast',
        AI_MODEL_SMART: 'cfg-smart',
        BLOB_DRIVER: 's3',
        S3_ENDPOINT: 'http://minio:9000',
        S3_BUCKET: 'cabinet',
        S3_ACCESS_KEY_ID: 'key',
        S3_SECRET_ACCESS_KEY: 'secret',
      }),
    );

    const blobs = (services.cabinet as BlobCabinet).blobs;
    expect(blobs).toBeInstanceOf(S3BlobStore);
    expect((blobs as S3BlobStore).bucket).toBe('cabinet');
    expect(await (blobs as S3BlobStore).client.config.forcePathStyle).toBe(true);
  });

  it('puts the Cabinet in the database when BLOB_DRIVER=postgres, capped only in hosted mode', () => {
    const blobsFor = (enforce: boolean) =>
      (createServices({ ...config, blob: { driver: 'postgres' }, allowance: { enforce } }).cabinet as BlobCabinet)
        .blobs as PostgresBlobStore;

    expect(blobsFor(true)).toBeInstanceOf(PostgresBlobStore);
    expect(blobsFor(true).limits).toBe(HOSTED_BLOB_LIMITS);
    expect(blobsFor(false).limits).toBeUndefined();
  });

  it('builds the AI client once, on first access', () => {
    const services = createServices(config);
    expect(services.ai).toBe(services.ai);
  });
});

describe('createLazyServices', () => {
  it('does not build anything until a service is used, then builds once', async () => {
    const store = { getClient: vi.fn().mockResolvedValue({ id: 'u1' }) };
    const factory = vi.fn(() => ({ config, store, cabinet: {}, ai: {} }) as any);
    const services = createLazyServices(factory);

    expect(factory).not.toHaveBeenCalled();

    await expect(services.store.getClient('u1')).resolves.toEqual({ id: 'u1' });
    await services.store.getClient('u2');

    expect(factory).toHaveBeenCalledTimes(1);
    expect(store.getClient).toHaveBeenCalledWith('u2');
    expect(services.getServices().store).toBe(store);
  });

  it('keeps `this` bound to the real service', async () => {
    class Impl {
      name = 'impl';
      async who() {
        return this.name;
      }
    }
    const services = createLazyServices(() => ({ config, store: new Impl(), cabinet: {}, ai: {} }) as any);

    await expect((services.store as any).who()).resolves.toBe('impl');
  });

  it('surfaces a config error on first use', () => {
    const services = createLazyServices(() => createServices(loadConfig({})));

    expect(() => services.store.getClient('u1')).toThrow(/Invalid configuration/);
  });
});
