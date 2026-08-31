import { vi, describe, it, expect, beforeEach } from 'vitest';

// Pre-set NODE_ENV to prevent server listening during import
process.env.NODE_ENV = 'test';

// Import processEmail and draftSchema
import { processEmail } from '../index.js';
import { draftSchema } from '@plaintextops/adk';

describe('gmail-worker - processEmail integration tests', () => {
  let mockStore;
  let mockGemini;
  let mockGmail;
  let mockCabinet;
  let mockDeps;

  beforeEach(() => {
    vi.clearAllMocks();

    mockStore = {
      addProcessedMessage: vi.fn(),
      addActivity: vi.fn(),
      addPendingDraft: vi.fn(),
      incrementAnalytics: vi.fn(),
      getFilesFromRegistry: vi.fn().mockResolvedValue([])
    };

    mockGemini = {
      draftEmailWithContext: vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        confidenceLevel: 'HIGH',
        draftResponse: 'Dear Sender, thank you for your interest.',
        attachment_uuids: []
      })
    };

    mockGmail = {
      users: {
        drafts: {
          create: vi.fn().mockResolvedValue({ data: { id: 'draft_999' } })
        }
      }
    };

    mockCabinet = {
      downloadFile: vi.fn()
    };

    mockDeps = {
      store: mockStore,
      gemini: mockGemini,
      gmail: mockGmail,
      cabinet: mockCabinet
    };
  });

  it('1. ignores emails where the sender is "me"', async () => {
    const emailData = {
      id: 'msg123',
      threadId: 'thread456',
      snippet: 'Testing ignore self',
      payload: {
        headers: [
          { name: 'Subject', value: 'Self Email' },
          { name: 'From', value: 'me' }
        ]
      }
    };

    const client = {
      id: 'client_xyz',
      email: 'client@example.com',
      refreshToken: 'token123',
      status: 'approved',
      workerActive: true,
      draftsCreated: 0,
      processedMessageIds: [],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    // Should still mark as processed to avoid double-scans
    expect(mockStore.addProcessedMessage).toHaveBeenCalledWith('client_xyz', 'msg123');
    // But should NOT call Gemini or Gmail
    expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
    expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
  });

  it('2. ignores emails where the sender matches client.id', async () => {
    const emailData = {
      id: 'msg123',
      threadId: 'thread456',
      snippet: 'Testing client ID sender',
      payload: {
        headers: [
          { name: 'Subject', value: 'Self Email' },
          { name: 'From', value: 'client_xyz <client_xyz>' }
        ]
      }
    };

    const client = {
      id: 'client_xyz',
      email: 'client@example.com',
      refreshToken: 'token123',
      status: 'approved',
      workerActive: true,
      draftsCreated: 0,
      processedMessageIds: [],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    expect(mockStore.addProcessedMessage).toHaveBeenCalledWith('client_xyz', 'msg123');
    expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
    expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
  });

  it('3. ignores emails where the sender matches client.email', async () => {
    const emailData = {
      id: 'msg123',
      threadId: 'thread456',
      snippet: 'Testing client email sender',
      payload: {
        headers: [
          { name: 'Subject', value: 'Self Email' },
          { name: 'From', value: 'MJ <client@example.com>' }
        ]
      }
    };

    const client = {
      id: 'client_xyz',
      email: 'client@example.com',
      refreshToken: 'token123',
      status: 'approved',
      workerActive: true,
      draftsCreated: 0,
      processedMessageIds: [],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    expect(mockStore.addProcessedMessage).toHaveBeenCalledWith('client_xyz', 'msg123');
    expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
    expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
  });

  it('4. ignores the email if its message.id exists in the processedMessageIds array', async () => {
    const emailData = {
      id: 'msg_already_processed',
      threadId: 'thread456',
      snippet: 'Normal email snippet',
      payload: {
        headers: [
          { name: 'Subject', value: 'Inquiry' },
          { name: 'From', value: 'Prospect <prospect@example.com>' }
        ]
      }
    };

    const client = {
      id: 'client_xyz',
      email: 'client@example.com',
      refreshToken: 'token123',
      status: 'approved',
      workerActive: true,
      draftsCreated: 0,
      processedMessageIds: ['msg_already_processed'],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    // Should return early BEFORE marking as processed or calling API
    expect(mockStore.addProcessedMessage).not.toHaveBeenCalled();
    expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
    expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
  });

    describe('Launch Gates - "Three Allowlists" Sync & Status Authorization', () => {
    it('strictly ignores email processing if client.status is pending_approval', async () => {
      const emailData = {
        id: 'msg_pending_user',
        threadId: 'thread_pending',
        snippet: 'Inquiry from lead',
        payload: {
          headers: [
            { name: 'Subject', value: 'Lead Inquiry' },
            { name: 'From', value: 'lead@example.com' }
          ]
        }
      };

      const pendingClient = {
        id: 'user_pending',
        email: 'pending@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'pending_approval',
        workerActive: true,
        draftsCreated: 0,
        processedMessageIds: []
      };

      await expect(processEmail(emailData, pendingClient, mockDeps)).resolves.not.toThrow();

      expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
      expect(mockStore.addProcessedMessage).not.toHaveBeenCalled();
      expect(mockStore.addActivity).not.toHaveBeenCalled();
    });

    it('strictly ignores email processing if client.status is rejected or undefined', async () => {
      const emailData = {
        id: 'msg_rejected_user',
        threadId: 'thread_rejected',
        snippet: 'Inquiry',
        payload: {
          headers: [
            { name: 'Subject', value: 'Inquiry' },
            { name: 'From', value: 'lead@example.com' }
          ]
        }
      };

      const rejectedClient = {
        id: 'user_rejected',
        email: 'rejected@example.com',
        refreshToken: 'token123',
        status: 'rejected',
        workerActive: true,
        draftsCreated: 0
      };

      await processEmail(emailData, rejectedClient, mockDeps);
      expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();

      const unapprovedClient = {
        id: 'user_no_status',
        email: 'nostatus@example.com',
        refreshToken: 'token123',
        workerActive: true,
        draftsCreated: 0
      };

      await processEmail(emailData, unapprovedClient, mockDeps);
      expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });

    it('processes email normally when client.status is approved', async () => {
      const emailData = {
        id: 'msg_approved_user',
        threadId: 'thread_approved',
        snippet: 'Inquiry from lead',
        payload: {
          headers: [
            { name: 'Subject', value: 'Lead Inquiry' },
            { name: 'From', value: 'lead@example.com' }
          ]
        }
      };

      const approvedClient = {
        id: 'user_approved',
        email: 'approved@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        draftsCreated: 5,
        processedMessageIds: []
      };

      // Mock triage step and evaluation step for happy path
      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'Interested in services'
      });
      mockGemini.evaluateDraft = vi.fn().mockResolvedValue({
        cleared: true
      });

      await processEmail(emailData, approvedClient, mockDeps);

      expect(mockGemini.draftEmailWithContext).toHaveBeenCalledTimes(1);
      expect(mockGmail.users.drafts.create).toHaveBeenCalledTimes(1);
      expect(mockStore.addPendingDraft).toHaveBeenCalledTimes(1);
      expect(mockStore.incrementAnalytics).toHaveBeenCalledWith('user_approved', 'draftsCreated');
    });
  });

  describe('Trial Expiration State', () => {
    it('safely halts processing without throwing errors when draftsCreated >= 50', async () => {
      const emailData = {
        id: 'msg_trial_50',
        threadId: 'thread_trial_50',
        snippet: 'Inquiry from lead',
        payload: {
          headers: [
            { name: 'Subject', value: 'Lead Inquiry' },
            { name: 'From', value: 'lead@example.com' }
          ]
        }
      };

      const expiredClient = {
        id: 'user_trial_expired',
        email: 'trial@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        draftsCreated: 50,
        processedMessageIds: []
      };

      // Must safely halt and not throw
      await expect(processEmail(emailData, expiredClient, mockDeps)).resolves.not.toThrow();

      expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
      expect(mockStore.addProcessedMessage).not.toHaveBeenCalled();
      expect(mockStore.addActivity).not.toHaveBeenCalled();
    });

    it('safely halts processing without throwing errors when draftsCreated > 50 (e.g. 75)', async () => {
      const emailData = {
        id: 'msg_trial_75',
        threadId: 'thread_trial_75',
        snippet: 'Inquiry from lead',
        payload: {
          headers: [
            { name: 'Subject', value: 'Lead Inquiry' },
            { name: 'From', value: 'lead@example.com' }
          ]
        }
      };

      const expiredClient = {
        id: 'user_trial_expired_75',
        email: 'trial75@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        draftsCreated: 75,
        processedMessageIds: []
      };

      await expect(processEmail(emailData, expiredClient, mockDeps)).resolves.not.toThrow();

      expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });

    it('safely halts processing without throwing errors when trialStartedAt is older than 14 days', async () => {
      const emailData = {
        id: 'msg_trial_days_expired',
        threadId: 'thread_trial_days_expired',
        snippet: 'Inquiry from lead',
        payload: {
          headers: [
            { name: 'Subject', value: 'Lead Inquiry' },
            { name: 'From', value: 'lead@example.com' }
          ]
        }
      };

      const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
      const expiredClient = {
        id: 'user_trial_days_expired',
        email: 'trialdays@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        draftsCreated: 10,
        trialStartedAt: fifteenDaysAgo,
        processedMessageIds: []
      };

      await expect(processEmail(emailData, expiredClient, mockDeps)).resolves.not.toThrow();

      expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });

    it('proceeds with processing when draftsCreated is below 50 (e.g. 49) within trial period', async () => {
      const emailData = {
        id: 'msg_trial_49',
        threadId: 'thread_trial_49',
        snippet: 'Inquiry from lead',
        payload: {
          headers: [
            { name: 'Subject', value: 'Lead Inquiry' },
            { name: 'From', value: 'lead@example.com' }
          ]
        }
      };

      const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      const validClient = {
        id: 'user_trial_valid_49',
        email: 'trial49@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        draftsCreated: 49,
        trialStartedAt: twoDaysAgo,
        processedMessageIds: []
      };

      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'Interested in services'
      });
      mockGemini.evaluateDraft = vi.fn().mockResolvedValue({
        cleared: true
      });

      await processEmail(emailData, validClient, mockDeps);

      expect(mockGemini.draftEmailWithContext).toHaveBeenCalledTimes(1);
      expect(mockGmail.users.drafts.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('Schema Contract Tests', () => {
    it('ensures draftSchema defines attachment_uuids and NOT attachments', () => {
      expect(draftSchema).toBeDefined();
      expect(draftSchema.properties).toHaveProperty('attachment_uuids');
      expect(draftSchema.properties).not.toHaveProperty('attachments');
      expect(draftSchema.properties.attachment_uuids.type).toBe('array');
    });

    it('ensures all keys processed by the worker exist in draftSchema definition', () => {
      const expectedWorkerKeys = [
        'category',
        'isActionable',
        'priority',
        'draftResponse',
        'confidenceLevel',
        'missingContext',
        'requirements',
        'requirementsMet',
        'attachment_uuids',
        'isTransient'
      ];

      for (const key of expectedWorkerKeys) {
        expect(draftSchema.properties).toHaveProperty(key);
      }
    });
  });
});
