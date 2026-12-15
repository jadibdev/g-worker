import { vi, describe, it, expect, beforeEach } from 'vitest';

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
  mockGetFilesFromRegistry: vi.fn().mockResolvedValue([])
}));

// 1. Mock Next.js headers/cache
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn().mockImplementation((name) => {
      if (name === '__session') return { value: 'user_cookie' };
      return null;
    }),
    set: vi.fn(),
    delete: vi.fn()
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
      getFilesFromRegistry: mocks.mockGetFilesFromRegistry
    },
    cabinet: {
      downloadFile: mocks.mockDownloadFile,
      uploadFile: mocks.mockUploadFile,
      deleteFile: mocks.mockDeleteFile
    },
    ai: {}
  }
}));

// 5. Mock the rest of @g-worker/adk using hoisted mocks
vi.mock('@g-worker/adk', () => {
  return {
    GoogleOAuthClient: vi.fn().mockImplementation(function () { return {
      setRefreshToken: vi.fn(),
      getClient: vi.fn().mockReturnValue({})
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
  getMetadata
} from '../src/app/actions';
import { uploadToCabinet } from '../src/app/cabinetActions';
import { services } from '@/lib/services';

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

  describe('uploadToCabinet Rollback Verification', () => {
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

