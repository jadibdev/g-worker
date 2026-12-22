import { createHash, createHmac } from 'node:crypto';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

// Use vi.hoisted to ensure these mocks are initialized before hoisted vi.mock calls
const mocks = vi.hoisted(() => ({
  mockDraftsCreate: vi.fn().mockResolvedValue({ data: { id: 'draft_456' } }),
  mockGetClientWithActivities: vi.fn(),
  mockGetClientMeta: vi.fn(),
  mockSaveClient: vi.fn(),
  mockAddActivity: vi.fn(),
  mockDeleteActivity: vi.fn(),
  mockAddPendingDraft: vi.fn(),
  mockIncrementAnalytics: vi.fn(),
  mockDownloadFile: vi.fn().mockResolvedValue(Buffer.from('mock resume content')),
  mockUploadFile: vi.fn().mockResolvedValue({ success: true }),
  mockDeleteFile: vi.fn().mockResolvedValue(true),
  mockGetClient: vi.fn().mockResolvedValue({ id: 'user_123', status: 'approved', cabinet: [] }),
  mockAddFileToRegistry: vi.fn().mockResolvedValue(true),
  mockHardDeleteFileFromRegistry: vi.fn(),
  mockGetFileFromRegistry: vi.fn(),
  mockGetFilesFromRegistry: vi.fn().mockResolvedValue([]),
  mockChargeRedraft: vi.fn().mockResolvedValue(true),
  mockGetClientFull: vi.fn(),
  mockDeleteAllFiles: vi.fn(),
  mockDeleteClient: vi.fn().mockResolvedValue(undefined),
  mockRevokeToken: vi.fn().mockResolvedValue(undefined),
  mockCookieDelete: vi.fn()
}));

// 1. Mock Next.js headers/cache
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn().mockImplementation((name) => {
      if (name === '__session') return { value: 'user_cookie' };
      return null;
    }),
    set: vi.fn(),
    delete: mocks.mockCookieDelete
  })
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  unstable_noStore: vi.fn()
}));

// 2. Mock Session library
vi.mock('@/lib/session', () => ({
  getUserId: vi.fn().mockResolvedValue('user_123')
}));

// 3. Mock Google APIs using hoisted mocks
vi.mock('@googleapis/gmail', () => ({
  gmail: vi.fn().mockReturnValue({
    users: {
      drafts: {
        create: mocks.mockDraftsCreate
      }
    }
  })
}));

// 4. Mock the dashboard's composition root (@/lib/services) using hoisted mocks
vi.mock('@/lib/services', () => ({
  services: {
    store: {
      getClientWithActivities: mocks.mockGetClientWithActivities,
      getClientMeta: mocks.mockGetClientMeta,
      saveClient: mocks.mockSaveClient,
      addActivity: mocks.mockAddActivity,
      deleteActivity: mocks.mockDeleteActivity,
      addPendingDraft: mocks.mockAddPendingDraft,
      incrementAnalytics: mocks.mockIncrementAnalytics,
      getClient: mocks.mockGetClient,
      addFileToRegistry: mocks.mockAddFileToRegistry,
      hardDeleteFileFromRegistry: mocks.mockHardDeleteFileFromRegistry,
      getFileFromRegistry: mocks.mockGetFileFromRegistry,
      getFilesFromRegistry: mocks.mockGetFilesFromRegistry,
      chargeRedraft: mocks.mockChargeRedraft,
      getClientFull: mocks.mockGetClientFull,
      deleteClient: mocks.mockDeleteClient
    },
    cabinet: {
      downloadFile: mocks.mockDownloadFile,
      uploadFile: mocks.mockUploadFile,
      deleteFile: mocks.mockDeleteFile,
      deleteAllFiles: mocks.mockDeleteAllFiles
    },
    ai: {}
  }
}));

// 5. Mock the rest of @g-worker/adk using hoisted mocks
vi.mock('@g-worker/adk', () => {
  return {
    GoogleOAuthClient: vi.fn().mockImplementation(function () { return {
      setRefreshToken: vi.fn(),
      getClient: vi.fn().mockReturnValue({}),
      revokeToken: mocks.mockRevokeToken
    }; }),
    ContextGuard: vi.fn().mockImplementation(function () { return {
      processResponse: vi.fn().mockResolvedValue({
        isTransient: false,
        isComplete: true,
        remaining: [],
        analysis: {
          draftResponse: 'Draft response created.',
          category: 'LEAD',
          attachments: ['Resume.md']
        }
      })
    }; }),
    CorrectionProcessor: vi.fn().mockImplementation(function () { return {
      generalize: vi.fn().mockResolvedValue('Generalized rule text.')
    }; }),
    GmailUtils: {
      getMimeType: vi.fn().mockReturnValue('application/pdf'),
      extractEmail: vi.fn().mockReturnValue('sender@example.com'),
      makeEmail: vi.fn().mockReturnValue('raw_mime_message')
    },
    parseAttachment: vi.fn().mockResolvedValue('Sample extracted text')
  };
});

// Import actions after mocks are declared
import { 
  submitContextRule, 
  submitCorrectionRule, 
  getClientData,
  getMetadata,
  saveBusinessContext,
  setMarkAsRead,
  deleteMyData
} from '../src/app/actions';
import { uploadToCabinet, removeFromCabinet } from '../src/app/cabinetActions';
import { services } from '@/lib/services';
import { ContextGuard, CorrectionProcessor, parseAttachment } from '@g-worker/adk';

describe('Dashboard Server Actions', () => {
  describe('browser boundary: getClientData / getMetadata', () => {
    const serverClient = {
      id: 'user_123',
      email: 'user@example.com',
      refreshToken: '1//secret-refresh-token',
      hasRefreshToken: true,
      lastHeartbeat: new Date().toISOString(),
      activities: [],
    };

    it('getClientData never returns the refresh token', async () => {
      mocks.mockGetClientWithActivities.mockResolvedValueOnce({ ...serverClient });
      const data = await getClientData();

      expect(data).not.toHaveProperty('refreshToken');
      expect(JSON.stringify(data)).not.toContain('secret-refresh-token');
      expect(data).toMatchObject({ id: 'user_123', hasRefreshToken: true, isWorkerLive: true });
    });

    it('getClientData tells the page whether the email allowance is enforced', async () => {
      const mocked = services as unknown as { config?: unknown };
      try {
        mocked.config = { allowance: { enforce: true } };
        mocks.mockGetClientWithActivities.mockResolvedValueOnce({ ...serverClient, emailAllowance: 15, emailsUsed: 3 });
        expect(await getClientData()).toMatchObject({ allowanceEnforced: true, emailAllowance: 15, emailsUsed: 3 });

        mocked.config = { allowance: { enforce: false } };
        mocks.mockGetClientWithActivities.mockResolvedValueOnce({ ...serverClient });
        expect(await getClientData()).toMatchObject({ allowanceEnforced: false });
      } finally {
        delete mocked.config;
      }
    });

    it('getMetadata tells Settings it is on the hosted site', async () => {
      mocks.mockGetClientMeta.mockResolvedValue({ id: 'user_123' });
      (services as any).config = { allowance: { enforce: true }, openSignup: true };
      try {
        expect(await getMetadata()).toMatchObject({ allowanceEnforced: true, keepsUsageFingerprint: true });
      } finally {
        delete (services as any).config;
      }
      expect(await getMetadata()).toMatchObject({ allowanceEnforced: false, keepsUsageFingerprint: false });
    });

    it('getMetadata never returns the refresh token', async () => {
      const { activities: _a, ...meta } = serverClient;
      mocks.mockGetClientMeta.mockResolvedValueOnce(meta);
      const data = await getMetadata();

      expect(data).not.toHaveProperty('refreshToken');
      expect(JSON.stringify(data)).not.toContain('secret-refresh-token');
      expect(data).toMatchObject({ id: 'user_123', hasRefreshToken: true });
    });

    it('reports hasRefreshToken: false when no token is stored', async () => {
      mocks.mockGetClientMeta.mockResolvedValueOnce({ id: 'user_123', hasRefreshToken: false });
      expect(await getMetadata()).toMatchObject({ hasRefreshToken: false });
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('submitContextRule', () => {
    it('successfully processes Amber Card response and generates draft when requirements met', async () => {
      const mockClient = {
        id: 'user_123',
        refreshToken: 'refresh_token_abc',
        learnedRules: [],
        cabinet: [{ id: 'file_123', name: 'Resume.md', storageName: 'storage_resume_md', type: 'Resume' }],
        activities: [
          {
            id: 123,
            type: 'context_needed',
            sender: 'Boss <sender@example.com>',
            subject: 'Send resume',
            rfcMessageId: '<rfc-id>',
            threadId: 'thread_xyz',
            category: 'LEAD',
            requirements: ['Resume']
          }
        ]
      };
      mocks.mockGetClientWithActivities.mockResolvedValue(mockClient);

      await submitContextRule(123, 'Please attach my resume', ['file_123']);

      // Assert ClientStore calls
      expect(mocks.mockGetClientWithActivities).toHaveBeenCalledWith('user_123');
      expect(mocks.mockSaveClient).toHaveBeenCalledWith('user_123', expect.objectContaining({
        learnedRules: expect.arrayContaining([
          expect.objectContaining({ rule: 'Generalized rule text.' })
        ])
      }));
      expect(mocks.mockDeleteActivity).toHaveBeenCalledWith('user_123', 123);
      expect(mocks.mockAddPendingDraft).toHaveBeenCalledWith('user_123', expect.objectContaining({
        draftId: 'draft_456',
        threadId: 'thread_xyz',
        subject: 'Send resume'
      }));
      expect(mocks.mockIncrementAnalytics).toHaveBeenCalledWith('user_123', 'draftsCreated');

      // Assert Gmail API call
      expect(mocks.mockDraftsCreate).toHaveBeenCalled();
    });
  });

  describe('submitCorrectionRule', () => {
    it('generalizes correction rule and saves it to ClientStore', async () => {
      const mockClient = {
        id: 'user_123',
        learnedRules: [],
        activities: [
          {
            id: 789,
            category: 'SUPPORT',
            description: 'Feedback query'
          }
        ]
      };
      mocks.mockGetClientWithActivities.mockResolvedValue(mockClient);

      await submitCorrectionRule(789, 'Always sign off with Cheers');

      expect(mocks.mockSaveClient).toHaveBeenCalledWith('user_123', expect.objectContaining({
        learnedRules: expect.arrayContaining([
          expect.objectContaining({ rule: 'Generalized rule text.', source: 'correction_loop' })
        ])
      }));
    });
  });

  describe('hosted: model calls draw on the re-draft budget', () => {
    const mocked = services as unknown as { config?: unknown };
    const amber = {
      id: 'user_123',
      refreshToken: 'refresh_token_abc',
      learnedRules: [],
      cabinet: [],
      activities: [{ id: 123, type: 'context_needed', sender: 'a <a@x.com>', subject: 's', threadId: 't', requirements: ['Resume'] }]
    };
    const hosted = () => { mocked.config = { allowance: { enforce: true } }; };
    afterEach(() => { delete mocked.config; });

    it('an Amber answer takes one unit before any model call', async () => {
      hosted();
      mocks.mockGetClientWithActivities.mockResolvedValue(amber);

      await submitContextRule(123, 'Please attach my resume');

      expect(mocks.mockChargeRedraft).toHaveBeenCalledTimes(1);
      expect(mocks.mockChargeRedraft).toHaveBeenCalledWith('user_123');
      expect(ContextGuard).toHaveBeenCalledTimes(1);
    });

    it('an Amber answer past the budget makes no model call and changes nothing', async () => {
      hosted();
      mocks.mockGetClientWithActivities.mockResolvedValue(amber);
      mocks.mockChargeRedraft.mockResolvedValueOnce(false);

      await expect(submitContextRule(123, 'Please attach my resume')).rejects.toThrow(/re-drafts/);

      expect(CorrectionProcessor).not.toHaveBeenCalled();
      expect(ContextGuard).not.toHaveBeenCalled();
      expect(mocks.mockSaveClient).not.toHaveBeenCalled();
      expect(mocks.mockDraftsCreate).not.toHaveBeenCalled();
    });

    it('a correction past the budget saves the raw text and makes no model call', async () => {
      hosted();
      mocks.mockGetClientWithActivities.mockResolvedValue({ id: 'user_123', learnedRules: [], activities: [] });
      mocks.mockChargeRedraft.mockResolvedValueOnce(false);

      await submitCorrectionRule(789, 'Always sign off with Cheers');

      expect(CorrectionProcessor).not.toHaveBeenCalled();
      expect(mocks.mockSaveClient).toHaveBeenCalledWith('user_123', expect.objectContaining({
        learnedRules: [expect.objectContaining({ rule: 'Always sign off with Cheers' })]
      }));
    });

    describe('uploadToCabinet OCR', () => {
      const upload = () => {
        const formData = new FormData();
        formData.append('file', new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }));
        return uploadToCabinet(formData);
      };
      /** The `ai` that uploadToCabinet hands to parseAttachment. */
      const parsedWith = async () => {
        mocks.mockGetClient.mockResolvedValue({ id: 'user_123', cabinet: [] });
        mocks.mockGetFilesFromRegistry.mockResolvedValue([]);
        mocks.mockUploadFile.mockResolvedValue({ success: true });
        mocks.mockAddFileToRegistry.mockResolvedValue(true);
        vi.mocked(parseAttachment).mockClear();
        await upload();
        return (vi.mocked(parseAttachment).mock.calls[0] as any)[2].ai;
      };
      const underlying = { ocrDocument: vi.fn().mockResolvedValue('scanned text') };
      const withAi = <T,>(run: () => Promise<T>) => {
        const mockedServices = services as unknown as { ai: unknown };
        const before = mockedServices.ai;
        mockedServices.ai = underlying;
        return run().finally(() => { mockedServices.ai = before; });
      };

      it('hosted: each OCR call takes a unit, and is not made once none is left', async () => {
        hosted();
        await withAi(async () => {
          const ai = await parsedWith();
          mocks.mockChargeRedraft.mockClear();
          underlying.ocrDocument.mockClear();

          expect(await ai.ocrDocument('b64', 'application/pdf')).toBe('scanned text');
          expect(mocks.mockChargeRedraft).toHaveBeenCalledTimes(1);

          mocks.mockChargeRedraft.mockResolvedValueOnce(false);
          expect(await ai.ocrDocument('b64', 'application/pdf')).toBe('');
          expect(underlying.ocrDocument).toHaveBeenCalledTimes(1); // only the first
        });
      });

      it('hosted: a text PDF never reaches OCR, so it costs nothing', async () => {
        hosted();
        await withAi(async () => {
          await parsedWith();
          expect(mocks.mockChargeRedraft).not.toHaveBeenCalled();
        });
      });

      it('self-hosted: the client is passed through untouched', async () => {
        await withAi(async () => {
          expect(await parsedWith()).toBe(underlying);
        });
      });
    });

    it('self-hosted (allowance off): the budget is never touched', async () => {
      mocks.mockGetClientWithActivities.mockResolvedValue({ id: 'user_123', learnedRules: [], activities: [] });

      await submitCorrectionRule(789, 'Always sign off with Cheers');

      expect(mocks.mockChargeRedraft).not.toHaveBeenCalled();
      expect(CorrectionProcessor).toHaveBeenCalledTimes(1);
    });
  });

  describe('saveBusinessContext', () => {
    it('stores only the known fields, as text within the limits, and leaves the worker switch alone', async () => {
      await saveBusinessContext({ businessName: ' Oasis ', keyInstructions: 'No weekends.\n\n Ask for photos. ', industry: 42, role: 'x'.repeat(5000), refreshToken: 'x' });
      expect(mocks.mockSaveClient).toHaveBeenCalledExactlyOnceWith('user_123', {
        businessContext: {
          source: 'user-confirmed', businessName: 'Oasis', role: 'x'.repeat(300), industry: '', businessDescription: '',
          signOff: '', commonTopics: [], keyInstructions: ['No weekends.', 'Ask for photos.'],
        },
      });
    });
  });

  describe('setMarkAsRead', () => {
    it.each([true, false])('saves the choice (%s) and ends the one-time offer either way', async (on) => {
      await setMarkAsRead(on);

      expect(mocks.mockSaveClient).toHaveBeenCalledWith('user_123', { markAsRead: on, markReadOfferDismissed: true });
    });
  });

  describe('deleteMyData', () => {
    const account = { id: 'user_123', refreshToken: 'rt-secret' };
    const mocked = services as unknown as { config?: unknown };
    beforeEach(() => {
      mocks.mockGetClientFull.mockResolvedValue(account);
      mocks.mockDeleteAllFiles.mockResolvedValue({ success: true });
    });
    afterEach(() => { delete mocked.config; });

    it('does nothing without the word DELETE', async () => {
      await expect(deleteMyData('delete')).rejects.toThrow(/DELETE/);

      expect(mocks.mockRevokeToken).not.toHaveBeenCalled();
      expect(mocks.mockDeleteAllFiles).not.toHaveBeenCalled();
      expect(mocks.mockDeleteClient).not.toHaveBeenCalled();
    });

    it('revokes the grant, deletes every stored byte, then the account, and signs out', async () => {
      await deleteMyData('DELETE');

      expect(mocks.mockRevokeToken).toHaveBeenCalledWith('rt-secret');
      expect(mocks.mockDeleteAllFiles).toHaveBeenCalledWith('user_123');
      expect(mocks.mockDeleteClient).toHaveBeenCalledWith('user_123', {}); // self-hosted keeps nothing
      expect(mocks.mockCookieDelete).toHaveBeenCalledWith('__session');
      // The account row goes last, so a failure earlier leaves it to retry.
      expect(mocks.mockDeleteAllFiles.mock.invocationCallOrder[0]).toBeLessThan(mocks.mockDeleteClient.mock.invocationCallOrder[0]);
    });

    it('hosted: keeps the usage under a keyed hash of the email, not a plain one', async () => {
      mocked.config = { openSignup: true, usageFingerprintKey: 'f'.repeat(32) };

      await deleteMyData('DELETE');

      const { keepUsageAs } = mocks.mockDeleteClient.mock.calls[0][1];
      expect(keepUsageAs).toBe(createHmac('sha256', 'f'.repeat(32)).update('user_123').digest('hex'));
      expect(keepUsageAs).not.toBe(createHash('sha256').update('user_123').digest('hex'));
    });

    it('keeps the account when the files cannot be deleted, so the user can try again', async () => {
      mocks.mockDeleteAllFiles.mockResolvedValueOnce({ error: 'storage down' });

      await expect(deleteMyData('DELETE')).rejects.toThrow(/storage down/);

      expect(mocks.mockDeleteClient).not.toHaveBeenCalled();
      expect(mocks.mockCookieDelete).not.toHaveBeenCalled();
    });

    it('skips the revoke for an account with no Gmail connection', async () => {
      mocks.mockGetClientFull.mockResolvedValue({ id: 'user_123', refreshToken: null });

      await deleteMyData('DELETE');

      expect(mocks.mockRevokeToken).not.toHaveBeenCalled();
      expect(mocks.mockDeleteClient).toHaveBeenCalled();
    });
  });

  describe('removing and replacing Cabinet files', () => {
    const mocked = services as unknown as { config?: unknown };
    const hosted = () => { mocked.config = { allowance: { enforce: true } }; };
    const pointers = () => mocks.mockSaveClient.mock.calls.map(([, data]) => data.cabinet);
    beforeEach(() => {
      mocks.mockGetClient.mockResolvedValue({ id: 'user_123', cabinet: ['file_1', 'file_2'] });
      mocks.mockGetFileFromRegistry.mockResolvedValue({ id: 'file_1', name: 'rates.txt', storageName: '1_rates.txt' });
      mocks.mockDeleteFile.mockResolvedValue({ success: true });
      mocks.mockHardDeleteFileFromRegistry.mockResolvedValue(undefined);
    });
    afterEach(() => { delete mocked.config; });

    it('hosted: deletes the bytes and the registry row, after unlisting the file', async () => {
      hosted();

      expect(await removeFromCabinet('file_1')).toEqual({ success: true });

      expect(mocks.mockDeleteFile).toHaveBeenCalledWith('user_123', '1_rates.txt');
      expect(mocks.mockHardDeleteFileFromRegistry).toHaveBeenCalledWith('user_123', 'file_1');
      expect(pointers()).toEqual([['file_2']]);
      expect(mocks.mockSaveClient.mock.invocationCallOrder[0]).toBeLessThan(mocks.mockDeleteFile.mock.invocationCallOrder[0]);
    });

    it('hosted: lists the file again when its bytes cannot be deleted', async () => {
      hosted();
      mocks.mockDeleteFile.mockResolvedValueOnce({ error: 'storage down' });

      expect(await removeFromCabinet('file_1')).toEqual({ error: 'Failed to remove file from Cabinet.' });

      expect(pointers()).toEqual([['file_2'], ['file_1', 'file_2']]);
      expect(mocks.mockHardDeleteFileFromRegistry).not.toHaveBeenCalled();
    });

    it('self-hosted: only unlists the file', async () => {
      await removeFromCabinet('file_1');

      expect(pointers()).toEqual([['file_2']]);
      expect(mocks.mockDeleteFile).not.toHaveBeenCalled();
      expect(mocks.mockHardDeleteFileFromRegistry).not.toHaveBeenCalled();
    });

    it.each([[true, 1], [false, 0]])('a same-name upload deletes the version it replaces (hosted %s)', async (enforce, deletions) => {
      if (enforce) hosted();
      mocks.mockGetFilesFromRegistry.mockResolvedValue([{ id: 'file_1', name: 'Rates.txt', storageName: '1_rates.txt' }]);
      mocks.mockUploadFile.mockResolvedValue({ success: true });
      mocks.mockAddFileToRegistry.mockResolvedValue(true);
      const formData = new FormData();
      formData.append('file', new File(['new'], 'rates.txt', { type: 'text/plain' }));

      await uploadToCabinet(formData);

      expect(mocks.mockDeleteFile).toHaveBeenCalledTimes(deletions);
      expect(mocks.mockHardDeleteFileFromRegistry).toHaveBeenCalledTimes(deletions);
    });
  });

  describe('uploadToCabinet Rollback Verification', () => {
    it('passes a size-cap refusal on to the user, and spends nothing on a file it did not store', async () => {
      mocks.mockGetClient.mockResolvedValue({ id: 'user_123', cabinet: [] });
      mocks.mockUploadFile.mockResolvedValue({ error: 'This file is too large. The limit is 4 MB per file.', limit: true });
      vi.mocked(parseAttachment).mockClear();
      const formData = new FormData();
      formData.append('file', new File(['x'], 'big.pdf', { type: 'application/pdf' }));

      expect(await uploadToCabinet(formData)).toEqual({ error: 'This file is too large. The limit is 4 MB per file.' });
      expect(parseAttachment).not.toHaveBeenCalled();
      expect(mocks.mockAddFileToRegistry).not.toHaveBeenCalled();
    });

    it('rolls back and calls cabinet.deleteFile() when ClientStore database update times out or fails', async () => {
      mocks.mockGetClient.mockResolvedValue({ id: 'user_123', cabinet: [] });
      mocks.mockGetFilesFromRegistry.mockResolvedValue([]);
      mocks.mockUploadFile.mockResolvedValue({ success: true });
      // Simulate database timeout / error when persisting file metadata
      mocks.mockAddFileToRegistry.mockRejectedValue(new Error('Firestore operation timed out (5000ms)'));

      const file = new File(['Sample file body contents for testing'], 'pricing_sheet.pdf', { type: 'application/pdf' });
      const formData = new FormData();
      formData.append('file', file);
      formData.append('description', 'Client pricing sheet');
      formData.append('type', 'Pricing');

      const response = await uploadToCabinet(formData);

      // Verify that upload was called
      expect(mocks.mockUploadFile).toHaveBeenCalledWith('user_123', expect.stringContaining('pricing_sheet.pdf'), expect.any(Buffer), 'application/pdf');

      // Verify that rollback deleteFile was called to prevent orphaned blobs
      expect(mocks.mockDeleteFile).toHaveBeenCalledWith('user_123', expect.stringContaining('pricing_sheet.pdf'));

      // Verify error message returned to caller
      expect(response).toEqual({ error: 'Failed to upload file to Cabinet.' });
    });
  });
});

