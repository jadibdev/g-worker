import type { AppConfig } from '../config.ts';
import type { DbHandle } from '../db/client.ts';
import type { BlobStore } from '../types/blob.ts';
import { LocalBlobStore } from './localBlobStore.ts';
import { PostgresBlobStore, type BlobLimits } from './postgresBlobStore.ts';
import { S3BlobStore } from './s3BlobStore.ts';

export { BlobCabinet } from './cabinet.ts';
export { InvalidBlobKeyError, validateKey } from './keys.ts';
export { LocalBlobStore } from './localBlobStore.ts';
export { PostgresBlobStore, BlobLimitError, HOSTED_BLOB_LIMITS } from './postgresBlobStore.ts';
export type { BlobLimits } from './postgresBlobStore.ts';
export { S3BlobStore } from './s3BlobStore.ts';
export type { S3BlobStoreOptions } from './s3BlobStore.ts';

/** Picks the driver named by `BLOB_DRIVER`. `db` and `limits` are for the `postgres` one. */
export function createBlobStore(config: AppConfig['blob'], db: DbHandle, limits?: BlobLimits): BlobStore {
  switch (config.driver) {
    case 'local':
      return new LocalBlobStore(config.localDir);
    case 's3':
      return new S3BlobStore(config.s3);
    case 'postgres':
      return new PostgresBlobStore(db.sql, limits);
  }
}
