import { describe, expect, it, vi } from 'vitest';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { S3BlobStore } from '../src/blob/s3BlobStore.ts';

/** Offline checks of request shapes and error mapping; the contract suite covers real endpoints. */

const options = { bucket: 'bucket', accessKeyId: 'id', secretAccessKey: 'secret' };

function storeWith(send: (cmd: unknown) => unknown) {
  const client = { send: vi.fn(async (cmd: unknown) => send(cmd)) } as unknown as S3Client;
  return { store: new S3BlobStore(options, client), send: (client as unknown as { send: ReturnType<typeof vi.fn> }).send };
}

function s3Error(name: string, status: number) {
  return Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
}

describe('S3BlobStore', () => {
  describe('client configuration', () => {
    it('uses path-style addressing for a custom endpoint (MinIO, R2, Supabase)', async () => {
      const store = new S3BlobStore({ ...options, endpoint: 'http://localhost:9000', region: 'auto' });

      expect(await store.client.config.forcePathStyle).toBe(true);
      expect(await store.client.config.region()).toBe('auto');
      const endpoint = await store.client.config.endpoint?.();
      expect(endpoint?.hostname).toBe('localhost');
      expect(endpoint?.port).toBe(9000);
      expect(await store.client.config.credentials()).toMatchObject({ accessKeyId: 'id', secretAccessKey: 'secret' });
    });

    it('uses virtual-hosted addressing and us-east-1 for AWS S3 by default', async () => {
      const store = new S3BlobStore(options);

      expect(await store.client.config.forcePathStyle).toBe(false);
      expect(await store.client.config.region()).toBe('us-east-1');
    });

    it('lets path-style be forced off for a custom endpoint', async () => {
      const store = new S3BlobStore({ ...options, endpoint: 'https://s3.example.com', forcePathStyle: false });

      expect(await store.client.config.forcePathStyle).toBe(false);
    });

    it('only sends checksums when an operation requires one', async () => {
      const store = new S3BlobStore({ ...options, endpoint: 'http://localhost:9000' });

      expect(await store.client.config.requestChecksumCalculation()).toBe('WHEN_REQUIRED');
      expect(await store.client.config.responseChecksumValidation()).toBe('WHEN_REQUIRED');
    });
  });

  it('puts with bucket, key, content type and length', async () => {
    const { store, send } = storeWith(() => ({}));
    await store.put('u1/a.pdf', Buffer.from('abc'), 'application/pdf');

    const cmd = send.mock.calls[0]![0] as PutObjectCommand;
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect(cmd.input).toMatchObject({ Bucket: 'bucket', Key: 'u1/a.pdf', ContentType: 'application/pdf', ContentLength: 3 });
  });

  it('gets the body as a Buffer', async () => {
    const { store, send } = storeWith(() => ({
      Body: { transformToByteArray: async () => new Uint8Array([104, 105]) },
    }));

    expect(await store.get('u1/a.txt')).toEqual(Buffer.from('hi'));
    expect(send.mock.calls[0]![0]).toBeInstanceOf(GetObjectCommand);
  });

  it('maps NoSuchKey on get to null', async () => {
    const { store } = storeWith(() => {
      throw s3Error('NoSuchKey', 404);
    });
    expect(await store.get('u1/missing')).toBeNull();
  });

  it('maps NotFound on head to null / false', async () => {
    const { store, send } = storeWith(() => {
      throw s3Error('NotFound', 404);
    });
    expect(await store.head('u1/missing')).toBeNull();
    expect(await store.exists('u1/missing')).toBe(false);
    expect(send.mock.calls[0]![0]).toBeInstanceOf(HeadObjectCommand);
  });

  it('returns content type and size from head', async () => {
    const { store } = storeWith(() => ({ ContentType: 'image/png', ContentLength: 42 }));
    expect(await store.head('u1/a.png')).toEqual({ contentType: 'image/png', size: 42 });
  });

  it('does not hide a missing bucket or other errors', async () => {
    const noBucket = storeWith(() => {
      throw s3Error('NoSuchBucket', 404);
    });
    await expect(noBucket.store.get('u1/a')).rejects.toThrow('NoSuchBucket');
    await expect(noBucket.store.exists('u1/a')).rejects.toThrow('NoSuchBucket');

    const denied = storeWith(() => {
      throw s3Error('AccessDenied', 403);
    });
    await expect(denied.store.get('u1/a')).rejects.toThrow('AccessDenied');
  });

  it('deletes by key', async () => {
    const { store, send } = storeWith(() => ({}));
    await store.delete('u1/a.pdf');

    const cmd = send.mock.calls[0]![0] as DeleteObjectCommand;
    expect(cmd).toBeInstanceOf(DeleteObjectCommand);
    expect(cmd.input).toEqual({ Bucket: 'bucket', Key: 'u1/a.pdf' });
  });

  it('deletes a prefix page by page', async () => {
    const { store, send } = storeWith((cmd) => {
      if (!(cmd instanceof ListObjectsV2Command)) return {};
      return cmd.input.ContinuationToken
        ? { Contents: [{ Key: 'u1/b' }], IsTruncated: false }
        : { Contents: [{ Key: 'u1/a' }], IsTruncated: true, NextContinuationToken: 'next' };
    });

    await store.deletePrefix('u1');

    const inputs = send.mock.calls.map((call) => (call[0] as ListObjectsV2Command).input);
    expect(inputs[0]).toMatchObject({ Prefix: 'u1/' });
    const deleted = send.mock.calls.map((c) => c[0]).filter((c) => c instanceof DeleteObjectsCommand);
    expect(deleted.map((c) => (c as DeleteObjectsCommand).input.Delete?.Objects)).toEqual([[{ Key: 'u1/a' }], [{ Key: 'u1/b' }]]);
  });

  it('fails a prefix delete that S3 only partly carried out', async () => {
    const { store } = storeWith((cmd) =>
      cmd instanceof ListObjectsV2Command ? { Contents: [{ Key: 'u1/a' }] } : { Errors: [{ Message: 'denied' }] },
    );
    await expect(store.deletePrefix('u1')).rejects.toThrow(/denied/);
  });

  it('rejects unsafe keys before calling S3', async () => {
    const { store, send } = storeWith(() => ({}));
    await expect(store.put('../x', Buffer.from('x'), 'text/plain')).rejects.toThrow(/Invalid blob key/);
    expect(send).not.toHaveBeenCalled();
  });
});
