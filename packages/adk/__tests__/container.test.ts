import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';

vi.mock('@google-cloud/firestore', () => ({
  Firestore: vi.fn().mockImplementation((options) => ({ options, collection: vi.fn() })),
}));
vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn().mockImplementation((options) => ({ options })),
}));

import { createServices, createLazyServices } from '../src/container.ts';
import { loadConfig } from '../src/config.ts';
import { GeminiClient } from '../src/ai/geminiClient.js';
import { ClientStore } from '../src/store/clientStore.js';
import { BlobCabinet, LocalBlobStore, S3BlobStore } from '../src/blob/index.ts';

const config = loadConfig({
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  GOOGLE_CLOUD_PROJECT: 'cfg-project',
  GOOGLE_CLOUD_LOCATION: 'europe-west1',
  GOOGLE_APPLICATION_CREDENTIALS: '/keys/sa.json',
  BLOB_LOCAL_DIR: './tmp-blobs',
});

describe('createServices', () => {
  it('returns the existing implementations, configured from config rather than process.env', () => {
    const services = createServices(config);

    expect(services.config).toBe(config);
    expect(services.store).toBeInstanceOf(ClientStore);
    expect((services.store as any).db.options).toEqual({
      projectId: 'cfg-project',
      keyFilename: '/keys/sa.json',
      preferRest: true,
    });
    expect(services.cabinet).toBeInstanceOf(BlobCabinet);
    const blobs = (services.cabinet as BlobCabinet).blobs;
    expect(blobs).toBeInstanceOf(LocalBlobStore);
    expect((blobs as LocalBlobStore).root).toBe(path.resolve('./tmp-blobs'));
    expect(services.ai).toBeInstanceOf(GeminiClient);
    expect((services.ai as any).ai.options).toEqual({ vertexai: true, project: 'cfg-project', location: 'europe-west1' });
  });

  it('puts the Cabinet on S3 when BLOB_DRIVER=s3', async () => {
    const services = createServices(
      loadConfig({
        GOOGLE_CLIENT_ID: 'id',
        GOOGLE_CLIENT_SECRET: 'secret',
        GOOGLE_CLOUD_PROJECT: 'cfg-project',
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
