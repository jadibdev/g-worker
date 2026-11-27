import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlobStore } from '../src/types/blob.ts';
import { BlobCabinet } from '../src/blob/cabinet.ts';

/** Key layout and error shapes; the contract suite runs BlobCabinet against real drivers. */

function fakeStore(): BlobStore & { [K in keyof BlobStore]: ReturnType<typeof vi.fn> } {
  return {
    put: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(Buffer.from('data')),
    head: vi.fn().mockResolvedValue(null),
    delete: vi.fn().mockResolvedValue(undefined),
    exists: vi.fn().mockResolvedValue(true),
  };
}

describe('BlobCabinet', () => {
  let blobs: ReturnType<typeof fakeStore>;
  let cabinet: BlobCabinet;

  beforeEach(() => {
    blobs = fakeStore();
    cabinet = new BlobCabinet(blobs);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  describe('uploadFile', () => {
    it('stores at ${userId}/${storageName} and returns the storage name', async () => {
      const buf = Buffer.from('pdf');
      const result = await cabinet.uploadFile('user1', '1700_terms.pdf', buf, 'application/pdf');

      expect(blobs.put).toHaveBeenCalledWith('user1/1700_terms.pdf', buf, 'application/pdf');
      expect(result).toEqual({ success: true, storageName: '1700_terms.pdf' });
    });

    it('returns { error } instead of throwing', async () => {
      blobs.put.mockRejectedValue(new Error('disk full'));

      expect(await cabinet.uploadFile('user1', 'f.pdf', Buffer.from('x'), 'application/pdf')).toEqual({
        error: 'disk full',
      });
    });
  });

  describe('uploadInboundAttachment', () => {
    it('stores at ${userId}/inbound/${messageId}/${safeFilename} and returns the path', async () => {
      const result = await cabinet.uploadInboundAttachment('user1', 'msg_9', 'invoice.pdf', Buffer.from('x'), 'application/pdf');

      expect(blobs.put).toHaveBeenCalledWith('user1/inbound/msg_9/invoice.pdf', expect.any(Buffer), 'application/pdf');
      expect(result).toEqual({ success: true, path: 'user1/inbound/msg_9/invoice.pdf' });
    });

    it('replaces slashes and backslashes in the filename', async () => {
      const result = await cabinet.uploadInboundAttachment('u1', 'm1', '../../etc\\passwd', Buffer.from('x'), 'text/plain');

      expect(result).toEqual({ success: true, path: 'u1/inbound/m1/.._.._etc_passwd' });
    });

    it('returns { error } instead of throwing', async () => {
      blobs.put.mockRejectedValue(new Error('denied'));

      expect(await cabinet.uploadInboundAttachment('u1', 'm1', 'a.txt', Buffer.from('x'), 'text/plain')).toEqual({
        error: 'denied',
      });
    });
  });

  describe('downloadFile', () => {
    it('reads ${userId}/${filename}', async () => {
      expect(await cabinet.downloadFile('user1', 'file.pdf')).toEqual(Buffer.from('data'));
      expect(blobs.get).toHaveBeenCalledWith('user1/file.pdf');
    });

    it('resolves null for a missing file', async () => {
      blobs.get.mockResolvedValue(null);
      expect(await cabinet.downloadFile('user1', 'missing.pdf')).toBeNull();
    });

    it('resolves null on any error', async () => {
      blobs.get.mockRejectedValue(new Error('network'));
      expect(await cabinet.downloadFile('user1', 'file.pdf')).toBeNull();
    });
  });

  describe('deleteFile', () => {
    it('deletes ${userId}/${filename}', async () => {
      expect(await cabinet.deleteFile('user1', 'file.pdf')).toEqual({ success: true });
      expect(blobs.delete).toHaveBeenCalledWith('user1/file.pdf');
    });

    it('returns { error } instead of throwing', async () => {
      blobs.delete.mockRejectedValue(new Error('denied'));
      expect(await cabinet.deleteFile('user1', 'file.pdf')).toEqual({ error: 'denied' });
    });
  });
});
