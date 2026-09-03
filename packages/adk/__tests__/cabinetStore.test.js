import { vi, describe, it, expect, beforeEach } from 'vitest';
import { CabinetStore } from '../src/store/cabinetStore.js';

const { mockSave, mockDownload, mockDelete, mockFile, mockBucket, mockStorage } = vi.hoisted(() => {
  const mockSave = vi.fn().mockResolvedValue([{}]);
  const mockDownload = vi.fn().mockResolvedValue([Buffer.from('downloaded content')]);
  const mockDelete = vi.fn().mockResolvedValue([{}]);
  const mockFile = vi.fn((filePath) => ({
    filePath,
    save: mockSave,
    download: mockDownload,
    delete: mockDelete,
  }));
  const mockBucket = {
    file: mockFile,
    exists: vi.fn().mockResolvedValue([true]),
  };
  const mockStorage = {
    bucket: vi.fn().mockReturnValue(mockBucket),
    createBucket: vi.fn().mockResolvedValue([mockBucket]),
  };
  return { mockSave, mockDownload, mockDelete, mockFile, mockBucket, mockStorage };
});

vi.mock('@google-cloud/storage', () => {
  return {
    Storage: vi.fn().mockImplementation(() => mockStorage),
  };
});

describe('CabinetStore', () => {
  let store;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSave.mockResolvedValue([{}]);
    mockDownload.mockResolvedValue([Buffer.from('downloaded content')]);
    mockDelete.mockResolvedValue([{}]);
    store = new CabinetStore();
  });

  describe('uploadInboundAttachment', () => {
    it('saves file to GCS at path ${userId}/inbound/${messageId}/${filename} with contentType metadata', async () => {
      const userId = 'user_123';
      const messageId = 'msg_abc';
      const filename = 'invoice.pdf';
      const buffer = Buffer.from('pdf file buffer');
      const contentType = 'application/pdf';

      const result = await store.uploadInboundAttachment(userId, messageId, filename, buffer, contentType);

      expect(mockBucket.file).toHaveBeenCalledWith('user_123/inbound/msg_abc/invoice.pdf');
      expect(mockSave).toHaveBeenCalledWith(buffer, {
        metadata: { contentType: 'application/pdf' },
      });
      expect(result).toEqual({
        success: true,
        path: 'user_123/inbound/msg_abc/invoice.pdf',
      });
    });

    it('preserves exact filename including spaces and extensions in path', async () => {
      const userId = 'usr_456';
      const messageId = 'msg_789';
      const filename = 'financial report Q3.csv';
      const buffer = Buffer.from('col1,col2\nval1,val2');
      const contentType = 'text/csv';

      const result = await store.uploadInboundAttachment(userId, messageId, filename, buffer, contentType);

      expect(mockBucket.file).toHaveBeenCalledWith('usr_456/inbound/msg_789/financial report Q3.csv');
      expect(mockSave).toHaveBeenCalledWith(buffer, {
        metadata: { contentType: 'text/csv' },
      });
      expect(result).toEqual({
        success: true,
        path: 'usr_456/inbound/msg_789/financial report Q3.csv',
      });
    });

    it('returns error object when save fails', async () => {
      mockSave.mockRejectedValueOnce(new Error('GCS connection timeout'));

      const result = await store.uploadInboundAttachment('u1', 'm1', 'file.txt', Buffer.from('hi'), 'text/plain');

      expect(result).toEqual({
        error: 'GCS connection timeout',
      });
    });
  });

  describe('uploadFile', () => {
    it('saves file to GCS at ${userId}/${filename}', async () => {
      const result = await store.uploadFile('user1', 'file.pdf', Buffer.from('test'), 'application/pdf');

      expect(mockBucket.file).toHaveBeenCalledWith('user1/file.pdf');
      expect(mockSave).toHaveBeenCalledWith(Buffer.from('test'), {
        metadata: { contentType: 'application/pdf' },
      });
      expect(result).toEqual({ success: true, storageName: 'file.pdf' });
    });

    it('returns error object on failure', async () => {
      mockSave.mockRejectedValueOnce(new Error('Storage unavailable'));

      const result = await store.uploadFile('user1', 'file.pdf', Buffer.from('test'), 'application/pdf');

      expect(result).toEqual({ error: 'Storage unavailable' });
    });
  });

  describe('downloadFile', () => {
    it('retrieves buffer from GCS', async () => {
      const buffer = await store.downloadFile('user1', 'file.pdf');

      expect(mockBucket.file).toHaveBeenCalledWith('user1/file.pdf');
      expect(mockDownload).toHaveBeenCalledTimes(1);
      expect(buffer).toEqual(Buffer.from('downloaded content'));
    });

    it('returns null on failure', async () => {
      mockDownload.mockRejectedValueOnce(new Error('File not found'));

      const buffer = await store.downloadFile('user1', 'missing.pdf');

      expect(buffer).toBeNull();
    });
  });

  describe('deleteFile', () => {
    it('deletes file from GCS', async () => {
      const result = await store.deleteFile('user1', 'file.pdf');

      expect(mockBucket.file).toHaveBeenCalledWith('user1/file.pdf');
      expect(mockDelete).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ success: true });
    });

    it('returns error object on failure', async () => {
      mockDelete.mockRejectedValueOnce(new Error('Delete failed'));

      const result = await store.deleteFile('user1', 'file.pdf');

      expect(result).toEqual({ error: 'Delete failed' });
    });
  });

  describe('ensureBucket', () => {
    it('creates bucket if it does not exist', async () => {
      mockBucket.exists.mockResolvedValueOnce([false]);

      await store.ensureBucket();

      expect(mockStorage.createBucket).toHaveBeenCalledWith(store.bucketName);
    });

    it('does not create bucket if it already exists', async () => {
      mockBucket.exists.mockResolvedValueOnce([true]);

      await store.ensureBucket();

      expect(mockStorage.createBucket).not.toHaveBeenCalled();
    });
  });
});
