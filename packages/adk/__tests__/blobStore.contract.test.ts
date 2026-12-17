import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CreateBucketCommand, DeleteObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { BlobStore } from '../src/types/blob.ts';
import {
  BlobCabinet,
  BlobLimitError,
  HOSTED_BLOB_LIMITS,
  InvalidBlobKeyError,
  LocalBlobStore,
  PostgresBlobStore,
  S3BlobStore,
} from '../src/blob/index.ts';
import { createDb, type DbHandle } from '../src/db/client.ts';
import { runMigrations } from '../src/db/migrate.ts';

/**
 * One contract, run against every driver. LocalBlobStore always runs (in a temp
 * dir). S3BlobStore runs only when an S3-compatible endpoint is configured:
 *
 *   TEST_S3_ENDPOINT=http://localhost:9000 TEST_S3_BUCKET=gworker-test \
 *   TEST_S3_ACCESS_KEY_ID=minioadmin TEST_S3_SECRET_ACCESS_KEY=minioadmin npm test
 *
 * PostgresBlobStore runs when TEST_DATABASE_URL is set (CI does), in a database
 * of its own so it can't collide with the store contract, which wipes its one.
 *
 * (TEST_S3_REGION is optional.) The bucket is created if missing, and every key
 * the run writes sits under a random prefix that is removed afterwards.
 */

interface Harness {
  store: BlobStore;
  /** Prefix for every key, so S3 runs don't collide or leave debris. */
  prefix: string;
}

function blobStoreContract(name: string, setup: () => Promise<Harness>, teardown: () => Promise<void>) {
  describe(`BlobStore contract: ${name}`, () => {
    let store: BlobStore;
    let k: (key: string) => string;

    beforeAll(async () => {
      const h = await setup();
      store = h.store;
      k = (key) => `${h.prefix}${key}`;
    });
    afterAll(teardown);

    it('round-trips bytes and content type', async () => {
      const data = Buffer.from([0, 1, 2, 250, 255, 10, 13]);
      await store.put(k('u1/file.bin'), data, 'application/pdf');

      expect(await store.get(k('u1/file.bin'))).toEqual(data);
      expect(await store.head(k('u1/file.bin'))).toEqual({ contentType: 'application/pdf', size: data.length });
      expect(await store.exists(k('u1/file.bin'))).toBe(true);
    });

    it('deletePrefix removes everything under the prefix and nothing beside it', async () => {
      for (const key of ['del/a.txt', 'del/inbound/m1/b.txt', 'delta/c.txt']) {
        await store.put(k(key), Buffer.from('x'), 'text/plain');
      }

      await store.deletePrefix(k('del'));
      await store.deletePrefix(k('nothing-here'));

      expect(await store.exists(k('del/a.txt'))).toBe(false);
      expect(await store.exists(k('del/inbound/m1/b.txt'))).toBe(false);
      expect(await store.exists(k('delta/c.txt'))).toBe(true);
    });

    it('stores an empty blob', async () => {
      await store.put(k('u1/empty.txt'), Buffer.alloc(0), 'text/plain');

      expect(await store.get(k('u1/empty.txt'))).toEqual(Buffer.alloc(0));
      expect(await store.head(k('u1/empty.txt'))).toEqual({ contentType: 'text/plain', size: 0 });
    });

    it('overwrites an existing key, including its content type', async () => {
      await store.put(k('u1/over.txt'), Buffer.from('first version'), 'text/plain');
      await store.put(k('u1/over.txt'), Buffer.from('v2'), 'text/markdown');

      expect((await store.get(k('u1/over.txt')))?.toString()).toBe('v2');
      expect(await store.head(k('u1/over.txt'))).toEqual({ contentType: 'text/markdown', size: 2 });
    });

    it('returns null / false for a missing key', async () => {
      expect(await store.get(k('u1/missing.pdf'))).toBeNull();
      expect(await store.head(k('u1/missing.pdf'))).toBeNull();
      expect(await store.exists(k('u1/missing.pdf'))).toBe(false);
    });

    it('treats a key prefix as missing, not as a blob', async () => {
      await store.put(k('u2/inbound/m1/a.txt'), Buffer.from('a'), 'text/plain');

      expect(await store.get(k('u2/inbound'))).toBeNull();
      expect(await store.exists(k('u2/inbound/m1'))).toBe(false);
    });

    it('deletes a key, and deleting a missing key is not an error', async () => {
      await store.put(k('u1/gone.txt'), Buffer.from('bye'), 'text/plain');
      await store.delete(k('u1/gone.txt'));

      expect(await store.exists(k('u1/gone.txt'))).toBe(false);
      expect(await store.get(k('u1/gone.txt'))).toBeNull();
      await expect(store.delete(k('u1/gone.txt'))).resolves.toBeUndefined();
    });

    it('keeps sibling keys apart', async () => {
      await store.put(k('u3/a.txt'), Buffer.from('A'), 'text/plain');
      await store.put(k('u3/b.txt'), Buffer.from('B'), 'text/plain');
      await store.delete(k('u3/a.txt'));

      expect((await store.get(k('u3/b.txt')))?.toString()).toBe('B');
    });

    it('accepts the Cabinet key layouts, including unicode and spaces', async () => {
      const keys = [
        k('user@example.com/1700000000000_rates.pdf'),
        k('user@example.com/inbound/18c2f0a1b2/Q3 report (final) – ünïcode.pdf'),
      ];
      for (const key of keys) {
        await store.put(key, Buffer.from(key), 'application/pdf');
        expect((await store.get(key))?.toString()).toBe(key);
      }
    });

    describe('rejects unsafe keys', () => {
      const unsafe = [
        '',
        '..',
        '../escape.txt',
        'u1/../../escape.txt',
        'u1/./file.txt',
        'u1/.../file.txt',
        'u1//file.txt',
        'u1/',
        '/etc/passwd',
        '\\\\server\\share\\x',
        'u1\\..\\..\\escape.txt',
        'C:/Windows/win.ini',
        'c:escape.txt',
        'u1/file\u0000.txt',
        'u1/line\nbreak',
      ];

      for (const key of unsafe) {
        it(`${JSON.stringify(key)}`, async () => {
          await expect(store.put(key, Buffer.from('x'), 'text/plain')).rejects.toBeInstanceOf(InvalidBlobKeyError);
          await expect(store.get(key)).rejects.toBeInstanceOf(InvalidBlobKeyError);
          await expect(store.head(key)).rejects.toBeInstanceOf(InvalidBlobKeyError);
          await expect(store.exists(key)).rejects.toBeInstanceOf(InvalidBlobKeyError);
          await expect(store.delete(key)).rejects.toBeInstanceOf(InvalidBlobKeyError);
        });
      }
    });

    it('works as the backend of the Cabinet', async () => {
      const cabinet = new BlobCabinet(store);
      const user = k('cab-user');

      expect(await cabinet.uploadFile(user, '1_terms.pdf', Buffer.from('terms'), 'application/pdf')).toEqual({
        success: true,
        storageName: '1_terms.pdf',
      });
      expect((await cabinet.downloadFile(user, '1_terms.pdf'))?.toString()).toBe('terms');

      const inbound = await cabinet.uploadInboundAttachment(user, 'msg1', 'a/b\\c.pdf', Buffer.from('att'), 'application/pdf');
      expect(inbound).toEqual({ success: true, path: `${user}/inbound/msg1/a_b_c.pdf` });
      expect((await store.get(`${user}/inbound/msg1/a_b_c.pdf`))?.toString()).toBe('att');

      expect(await cabinet.deleteFile(user, '1_terms.pdf')).toEqual({ success: true });
      expect(await cabinet.downloadFile(user, '1_terms.pdf')).toBeNull();
    });
  });
}

// --- LocalBlobStore: always runs ---

let localRoot: string;
blobStoreContract(
  'LocalBlobStore',
  async () => {
    localRoot = await mkdtemp(path.join(os.tmpdir(), 'blobstore-'));
    return { store: new LocalBlobStore(localRoot), prefix: '' };
  },
  async () => {
    await rm(localRoot, { recursive: true, force: true });
  },
);

describe('LocalBlobStore on disk', () => {
  let root: string;
  let store: LocalBlobStore;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'blobstore-disk-'));
    store = new LocalBlobStore(root);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes the bytes under objects/ and the content type under meta/', async () => {
    await store.put('u1/report.pdf', Buffer.from('pdf'), 'application/pdf');

    expect(await readFile(path.join(root, 'objects', 'u1', 'report.pdf'), 'utf8')).toBe('pdf');
    expect(JSON.parse(await readFile(path.join(root, 'meta', 'u1', 'report.pdf.json'), 'utf8'))).toEqual({
      contentType: 'application/pdf',
    });
  });

  it('a key ending in .json cannot collide with metadata', async () => {
    await store.put('u1/data', Buffer.from('blob'), 'text/plain');
    await store.put('u1/data.json', Buffer.from('{"not":"meta"}'), 'application/json');

    expect(await store.head('u1/data')).toEqual({ contentType: 'text/plain', size: 4 });
    expect((await store.get('u1/data.json'))?.toString()).toBe('{"not":"meta"}');
  });

  it('leaves no temp files behind after writes', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.put('u1/concurrent.txt', Buffer.from(`v${i}`), 'text/plain')));

    expect(await readdir(path.join(root, 'tmp'))).toEqual([]);
    expect((await store.get('u1/concurrent.txt'))?.toString()).toMatch(/^v\d+$/);
  });

  it('defaults the content type when metadata is missing', async () => {
    await store.put('u1/nometa.bin', Buffer.from('x'), 'image/png');
    await rm(path.join(root, 'meta', 'u1', 'nometa.bin.json'));

    expect(await store.head('u1/nometa.bin')).toEqual({ contentType: 'application/octet-stream', size: 1 });
  });

  it('does not delete a directory of other keys', async () => {
    await store.put('u4/keep/a.txt', Buffer.from('a'), 'text/plain');
    await store.delete('u4/keep');

    expect(await store.exists('u4/keep/a.txt')).toBe(true);
  });

  it('never touches files outside the root', async () => {
    const outside = path.join(path.dirname(root), `outside-${randomUUID()}.txt`);
    await expect(store.put(`../${path.basename(outside)}`, Buffer.from('x'), 'text/plain')).rejects.toBeInstanceOf(
      InvalidBlobKeyError,
    );
    await expect(readFile(outside)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

// --- S3BlobStore: runs only against a configured endpoint ---

const s3Env = {
  endpoint: process.env.TEST_S3_ENDPOINT,
  bucket: process.env.TEST_S3_BUCKET,
  accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY,
  region: process.env.TEST_S3_REGION,
};
const s3Configured = Boolean(s3Env.endpoint && s3Env.bucket && s3Env.accessKeyId && s3Env.secretAccessKey);

if (s3Configured) {
  let s3: S3BlobStore;
  const prefix = `contract-${randomUUID()}/`;

  blobStoreContract(
    `S3BlobStore (${s3Env.endpoint})`,
    async () => {
      s3 = new S3BlobStore({
        endpoint: s3Env.endpoint,
        bucket: s3Env.bucket!,
        accessKeyId: s3Env.accessKeyId!,
        secretAccessKey: s3Env.secretAccessKey!,
        region: s3Env.region,
      });
      try {
        await s3.client.send(new CreateBucketCommand({ Bucket: s3.bucket }));
      } catch (err) {
        const name = (err as { name?: string }).name;
        if (name !== 'BucketAlreadyOwnedByYou' && name !== 'BucketAlreadyExists') throw err;
      }
      return { store: s3, prefix };
    },
    async () => {
      const listed = await s3.client.send(new ListObjectsV2Command({ Bucket: s3.bucket, Prefix: prefix }));
      for (const obj of listed.Contents ?? []) {
        await s3.client.send(new DeleteObjectCommand({ Bucket: s3.bucket, Key: obj.Key }));
      }
    },
  );
} else {
  describe.skip('BlobStore contract: S3BlobStore (set TEST_S3_ENDPOINT, TEST_S3_BUCKET, TEST_S3_ACCESS_KEY_ID, TEST_S3_SECRET_ACCESS_KEY)', () => {
    it('skipped', () => {});
  });
}

// --- PostgresBlobStore: runs only with TEST_DATABASE_URL ---

const databaseUrl = process.env.TEST_DATABASE_URL;

if (databaseUrl) {
  const name = 'gworker_blobs_test';
  const url = new URL(databaseUrl);
  url.pathname = `/${name}`;
  let handle: DbHandle;
  const open = async () => {
    const admin = createDb(databaseUrl, { max: 1 });
    await admin.sql.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.sql.unsafe(`CREATE DATABASE ${name}`);
    await admin.close();
    handle = createDb(url.toString(), { max: 10 });
    await runMigrations(handle.db);
    return handle;
  };

  blobStoreContract(
    'PostgresBlobStore',
    async () => ({ store: new PostgresBlobStore((await open()).sql), prefix: '' }),
    async () => {
      await handle.close();
    },
  );

  describe('PostgresBlobStore size caps', () => {
    let store: PostgresBlobStore;
    const limits = { fileBytes: 10, accountBytes: 25, totalBytes: 40 };
    const put = (key: string, size: number) => store.put(key, Buffer.alloc(size, 1), 'text/plain');

    beforeAll(async () => {
      store = new PostgresBlobStore((await open()).sql, limits);
    });
    afterAll(async () => {
      await handle.close();
    });
    beforeEach(async () => {
      await handle.sql`TRUNCATE blobs`;
    });

    it('takes a file at the per-file cap and refuses one byte more', async () => {
      await put('a/ok', 10);
      await expect(put('a/big', 11)).rejects.toBeInstanceOf(BlobLimitError);
      expect(await store.exists('a/big')).toBe(false);
    });

    it('caps each account, counting a replaced file once, and frees room on delete', async () => {
      await put('a/1', 10);
      await put('a/inbound/m1/2', 10);
      await put('a/3', 5);
      await expect(put('a/4', 1)).rejects.toThrow('file storage is full');
      await put('a/3', 5); // the same file again takes no more room
      await put('ab/1', 10); // another account, however similar its id

      await store.delete('a/1');
      await put('a/4', 10);
    });

    it('caps the whole instance', async () => {
      for (const key of ['a/1', 'b/1', 'c/1', 'd/1']) await put(key, 10);
      await expect(put('e/1', 1)).rejects.toThrow("G-worker's file storage is full");
    });

    it('does not let concurrent uploads overshoot', async () => {
      const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => put(`a/${i}`, 10)));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    });

    it('reaches the Cabinet as a refusal the user can be shown', async () => {
      const res = await new BlobCabinet(store).uploadFile('a', 'big', Buffer.alloc(11), 'text/plain');
      expect(res).toEqual({ error: expect.stringContaining('too large'), limit: true });
    });

    it('hosted caps leave room under the request and database limits', () => {
      expect(HOSTED_BLOB_LIMITS.fileBytes).toBeLessThan(4.5e6);
      expect(HOSTED_BLOB_LIMITS.totalBytes).toBeLessThan(1e9);
    });
  });
}
