/**
 * Blob storage contract (spec §5.4), implemented in P3 by `LocalBlobStore`
 * and `S3BlobStore`.
 *
 * Key layout: `${userId}/${storageName}` for Cabinet files and
 * `${userId}/inbound/${messageId}/${file}` for inbound attachments.
 */
export interface BlobStore {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** Resolves `null` when the key does not exist. */
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

// Today's CabinetStore reports failure as `{ error }` rather than throwing.
export type UploadResult =
  | { success: boolean; storageName: string; error?: undefined }
  | { success?: undefined; storageName?: undefined; error: string };
export type InboundUploadResult =
  | { success: boolean; path: string; error?: undefined }
  | { success?: undefined; path?: undefined; error: string };
export type DeleteResult = { success: boolean; error?: undefined } | { success?: undefined; error: string };

/**
 * The Cabinet operations call sites use today (`CabinetStore`, backed by GCS).
 * P3 can keep this surface by implementing it on top of a `BlobStore`, so the
 * dashboard and worker don't change when GCS goes away.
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
  /** GCS-only bucket bootstrap. @deprecated P3 drops it (blob drivers need no setup call). */
  ensureBucket(): Promise<void>;
}
