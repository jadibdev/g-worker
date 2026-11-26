import { Storage } from '@google-cloud/storage';

export class CabinetStore {
  /**
   * @param {{ projectId?: string, keyFilename?: string, bucketName?: string }} [options]
   *   Passed in by `createServices`; the env fallback is kept for the one-off scripts and tests.
   */
  constructor({
    projectId = process.env.GOOGLE_CLOUD_PROJECT,
    keyFilename = process.env.GOOGLE_APPLICATION_CREDENTIALS,
    bucketName = process.env.CABINET_BUCKET || `${process.env.GOOGLE_CLOUD_PROJECT}-cabinet`,
  } = {}) {
    this.storage = new Storage({
      projectId,
      keyFilename,
    });
    this.bucketName = bucketName;
    this.bucket = this.storage.bucket(this.bucketName);
  }

  async uploadFile(userId, filename, buffer, contentType) {
    try {
      const file = this.bucket.file(`${userId}/${filename}`);
      await file.save(buffer, {
        metadata: { contentType }
      });
      return { success: true, storageName: filename };
    } catch (err) {
      console.error(`[CabinetStore] Upload failed:`, err.message);
      return { error: err.message };
    }
  }

  async uploadInboundAttachment(userId, messageId, filename, buffer, contentType) {
    const safeFilename = filename.replace(/[\/\\]/g, '_');
    const storagePath = `${userId}/inbound/${messageId}/${safeFilename}`;
    try {
      const file = this.bucket.file(storagePath);
      await file.save(buffer, {
        metadata: { contentType }
      });
      return { success: true, path: storagePath };
    } catch (err) {
      console.error(`[CabinetStore] Inbound attachment upload failed:`, err.message);
      return { error: err.message };
    }
  }

  async downloadFile(userId, filename) {
    try {
      const file = this.bucket.file(`${userId}/${filename}`);
      const [buffer] = await file.download();
      return buffer;
    } catch (err) {
      console.error(`[CabinetStore] Download failed:`, err.message);
      return null;
    }
  }

  async deleteFile(userId, filename) {
    try {
      const file = this.bucket.file(`${userId}/${filename}`);
      await file.delete();
      return { success: true };
    } catch (err) {
      console.error(`[CabinetStore] Delete failed:`, err.message);
      return { error: err.message };
    }
  }

  async ensureBucket() {
    try {
      const [exists] = await this.bucket.exists();
      if (!exists) {
        console.log(`[CabinetStore] Creating bucket: ${this.bucketName}...`);
        await this.storage.createBucket(this.bucketName);
      }
    } catch (err) {
      console.warn(`[CabinetStore] Could not ensure bucket exists:`, err.message);
    }
  }
}
