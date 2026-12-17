import type { BlobStore, CabinetFiles, DeleteResult, InboundUploadResult, UploadResult } from '../types/blob.ts';
import { BlobLimitError } from './postgresBlobStore.ts';

/**
 * The Cabinet operations, on top of any `BlobStore` (spec §5.4). Replaces the
 * GCS-backed `CabinetStore`: same key layout, same results, so call sites
 * don't change.
 *
 * Keys: `${userId}/${storageName}` for Cabinet files and
 * `${userId}/inbound/${messageId}/${safeFilename}` for inbound attachments.
 */
export class BlobCabinet implements CabinetFiles {
  readonly blobs: BlobStore;

  constructor(blobs: BlobStore) {
    this.blobs = blobs;
  }

  async uploadFile(userId: string, filename: string, data: Buffer, contentType: string): Promise<UploadResult> {
    try {
      await this.blobs.put(`${userId}/${filename}`, data, contentType);
      return { success: true, storageName: filename };
    } catch (err) {
      console.error('[Cabinet] Upload failed:', message(err));
      return err instanceof BlobLimitError ? { error: err.message, limit: true } : { error: message(err) };
    }
  }

  async uploadInboundAttachment(
    userId: string,
    messageId: string,
    filename: string,
    data: Buffer,
    contentType: string,
  ): Promise<InboundUploadResult> {
    const safeFilename = filename.replace(/[/\\]/g, '_');
    const storagePath = `${userId}/inbound/${messageId}/${safeFilename}`;
    try {
      await this.blobs.put(storagePath, data, contentType);
      return { success: true, path: storagePath };
    } catch (err) {
      console.error('[Cabinet] Inbound attachment upload failed:', message(err));
      return { error: message(err) };
    }
  }

  async downloadFile(userId: string, filename: string): Promise<Buffer | null> {
    try {
      const data = await this.blobs.get(`${userId}/${filename}`);
      if (!data) console.error(`[Cabinet] Download failed: ${userId}/${filename} not found`);
      return data;
    } catch (err) {
      console.error('[Cabinet] Download failed:', message(err));
      return null;
    }
  }

  async deleteAllFiles(userId: string): Promise<DeleteResult> {
    try {
      await this.blobs.deletePrefix(userId);
      return { success: true };
    } catch (err) {
      console.error('[Cabinet] Delete of all files failed:', message(err));
      return { error: message(err) };
    }
  }

  async deleteFile(userId: string, filename: string): Promise<DeleteResult> {
    try {
      await this.blobs.delete(`${userId}/${filename}`);
      return { success: true };
    } catch (err) {
      console.error('[Cabinet] Delete failed:', message(err));
      return { error: message(err) };
    }
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
