import type { AppConfig } from '../config.ts';
import type { BlobStore } from '../types/blob.ts';
import { LocalBlobStore } from './localBlobStore.ts';
import { S3BlobStore } from './s3BlobStore.ts';

export { BlobCabinet } from './cabinet.ts';
export { InvalidBlobKeyError, validateKey } from './keys.ts';
export { LocalBlobStore } from './localBlobStore.ts';
export { S3BlobStore } from './s3BlobStore.ts';
export type { S3BlobStoreOptions } from './s3BlobStore.ts';

/** Picks the driver named by `BLOB_DRIVER`. */
export function createBlobStore(config: AppConfig['blob']): BlobStore {
  switch (config.driver) {
    case 'local':
      return new LocalBlobStore(config.localDir);
    case 's3':
      return new S3BlobStore(config.s3);
  }
}
