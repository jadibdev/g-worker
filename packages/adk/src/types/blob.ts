/**
 * Blob storage contract (spec §5.4), implemented by `LocalBlobStore`,
 * `S3BlobStore` and `PostgresBlobStore` (src/blob/). Keys are relative and `/`-separated; both drivers
 * reject empty, absolute, `.`/`..` and backslash keys with `InvalidBlobKeyError`.
 *
 * Key layout: `${userId}/${storageName}` for Cabinet files and
 * `${userId}/inbound/${messageId}/${file}` for inbound attachments.
 */
export interface BlobStore {
  /** Creates or replaces the blob. Readers never see a partial write. */
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** Resolves `null` when the key does not exist. */
  get(key: string): Promise<Buffer | null>;
  /** Content type and size, or `null` when the key does not exist. */
  head(key: string): Promise<BlobInfo | null>;
  /** Deleting a key that does not exist is not an error. */
  delete(key: string): Promise<void>;
  /** Deletes every key under `${prefix}/`, and nothing else. A prefix with no keys is not an error. */
  deletePrefix(prefix: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

export interface BlobInfo {
  contentType: string;
  size: number;
}

// The Cabinet reports failure as `{ error }` rather than throwing (as the old GCS CabinetStore did).
export type UploadResult =
  | { success: boolean; storageName: string; error?: undefined }
  /** `limit`: refused by a size cap, and `error` says so in words for the user. */
  | { success?: undefined; storageName?: undefined; error: string; limit?: boolean };
export type InboundUploadResult =
  | { success: boolean; path: string; error?: undefined }
  | { success?: undefined; path?: undefined; error: string };
export type DeleteResult = { success: boolean; error?: undefined } | { success?: undefined; error: string };

/**
 * The Cabinet operations the dashboard and worker use. Implemented by
 * `BlobCabinet` on top of any `BlobStore`.
 */
export interface CabinetFiles {
  uploadFile(userId: string, filename: string, data: Buffer, contentType: string): Promise<UploadResult>;
  uploadInboundAttachment(
    userId: string,
    messageId: string,
    filename: string,
    data: Buffer,
    contentType: string,
  ): Promise<InboundUploadResult>;
  /** Resolves `null` on any failure (the error is logged). */
  downloadFile(userId: string, filename: string): Promise<Buffer | null>;
  deleteFile(userId: string, filename: string): Promise<DeleteResult>;
  /** Every byte stored for the user: Cabinet files (removed ones too) and inbound attachments. */
  deleteAllFiles(userId: string): Promise<DeleteResult>;
}
