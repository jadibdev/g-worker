import { vi, describe, it, expect, beforeEach } from 'vitest';

// Use vi.hoisted to ensure these mocks are initialized before hoisted vi.mock calls
const mocks = vi.hoisted(() => ({
  mockDraftsCreate: vi.fn().mockResolvedValue({ data: { id: 'draft_456' } }),
  mockGetClientWithActivities: vi.fn(),
  mockSaveClient: vi.fn(),
  mockAddActivity: vi.fn(),
  mockDeleteActivity: vi.fn(),
  mockAddPendingDraft: vi.fn(),
  mockIncrementAnalytics: vi.fn(),
  mockDownloadFile: vi.fn().mockResolvedValue(Buffer.from('mock resume content')),
  mockUploadFile: vi.fn().mockResolvedValue({ success: true }),
  mockDeleteFile: vi.fn().mockResolvedValue(true),
  mockEnsureBucket: vi.fn().mockResolvedValue(true),
  mockGetClient: vi.fn().mockResolvedValue({ id: 'user_123', status: 'pending_approval', cabinet: [] }),
  mockAddFileToRegistry: vi.fn().mockResolvedValue(true),
  mockGetFilesFromRegistry: vi.fn().mockResolvedValue([])
}));

// 1. Mock Next.js headers/cache
vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn().mockImplementation((name) => {
      if (name === 'adminSession') return { value: 'admin_cookie' };
      if (name === 'sessionId') return { value: 'user_cookie' };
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
  verifySession: vi.fn((val) => {
    if (val === 'admin_cookie') return 'admin';
    if (val === 'user_cookie') return 'user_123';
    return null;
  }),
  signSession: vi.fn((val) => val + '_signed'),
  getUserId: vi.fn().mockResolvedValue('user_123')
}));

// 3. Mock Google APIs using hoisted mocks
vi.mock('googleapis', () => ({
  google: {
    gmail: vi.fn().mockReturnValue({
      users: {
        drafts: {
          create: mocks.mockDraftsCreate
        }
      }
    })
  }
}));

// 4. Mock @plaintextops/adk using hoisted mocks
vi.mock('@plaintextops/adk', () => {
  return {
    ClientStore: vi.fn().mockImplementation(() => ({
      getClientWithActivities: mocks.mockGetClientWithActivities,
      saveClient: mocks.mockSaveClient,
      addActivity: mocks.mockAddActivity,
      deleteActivity: mocks.mockDeleteActivity,
      addPendingDraft: mocks.mockAddPendingDraft,
      incrementAnalytics: mocks.mockIncrementAnalytics,
      getClient: mocks.mockGetClient,
      addFileToRegistry: mocks.mockAddFileToRegistry,
      getFilesFromRegistry: mocks.mockGetFilesFromRegistry
    })),
    CabinetStore: vi.fn().mockImplementation(() => ({
      downloadFile: mocks.mockDownloadFile,
      uploadFile: mocks.mockUploadFile,
      ensureBucket: mocks.mockEnsureBucket,
      deleteFile: mocks.mockDeleteFile
    })),
    GoogleOAuthClient: vi.fn().mockImplementation(() => ({
      setRefreshToken: vi.fn(),
      getClient: vi.fn().mockReturnValue({})
    })),
    GeminiClient: vi.fn().mockImplementation(() => ({})),
    ContextGuard: vi.fn().mockImplementation(() => ({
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
    })),
    CorrectionProcessor: vi.fn().mockImplementation(() => ({
      generalize: vi.fn().mockResolvedValue('Generalized rule text.')
    })),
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
  approveClient 
} from '../src/app/actions';
import { uploadToCabinet } from '../src/app/cabinetActions';

describe('Dashboard Server Actions', () => {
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

  describe('approveClient', () => {
    it('saves rules and updates client status to approved if admin session is valid', async () => {
      await approveClient('user_123', ['Seed Rule 1', 'Seed Rule 2']);

      expect(mocks.mockSaveClient).toHaveBeenCalledWith('user_123', expect.objectContaining({
        status: 'approved',
        learnedRules: expect.arrayContaining([
          expect.objectContaining({ rule: 'Seed Rule 1', source: 'admin-seed' }),
          expect.objectContaining({ rule: 'Seed Rule 2', source: 'admin-seed' })
        ])
      }));
    });
  });

  describe('uploadToCabinet GCS Rollback Verification', () => {
    it('rolls back and calls cabinet.deleteFile() when ClientStore database update times out or fails', async () => {
      mocks.mockGetClient.mockResolvedValue({ id: 'user_123', cabinet: [] });
      mocks.mockGetFilesFromRegistry.mockResolvedValue([]);
      mocks.mockEnsureBucket.mockResolvedValue(true);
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

      // Verify that rollback deleteFile was called to prevent orphaned GCS binaries
      expect(mocks.mockDeleteFile).toHaveBeenCalledWith('user_123', expect.stringContaining('pricing_sheet.pdf'));

      // Verify error message returned to caller
      expect(response).toEqual({ error: 'Failed to upload file to Cabinet.' });
    });
  });
});
