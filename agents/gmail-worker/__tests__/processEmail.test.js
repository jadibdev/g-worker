import { vi, describe, it, expect, beforeEach } from 'vitest';

// Pre-set NODE_ENV to prevent server listening during import
process.env.NODE_ENV = 'test';

// Import processEmail
import { processEmail } from '../index.js';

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
      incrementAnalytics: vi.fn()
    };

    mockGemini = {
      analyzeEmailWithContext: vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        confidenceLevel: 'HIGH',
        draftResponse: 'Dear Sender, thank you for your interest.',
        attachments: []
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
      processedMessageIds: [],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    // Should still mark as processed to avoid double-scans
    expect(mockStore.addProcessedMessage).toHaveBeenCalledWith('client_xyz', 'msg123');
    // But should NOT call Gemini or Gmail
    expect(mockGemini.analyzeEmailWithContext).not.toHaveBeenCalled();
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
      processedMessageIds: [],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    expect(mockStore.addProcessedMessage).toHaveBeenCalledWith('client_xyz', 'msg123');
    expect(mockGemini.analyzeEmailWithContext).not.toHaveBeenCalled();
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
      processedMessageIds: [],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    expect(mockStore.addProcessedMessage).toHaveBeenCalledWith('client_xyz', 'msg123');
    expect(mockGemini.analyzeEmailWithContext).not.toHaveBeenCalled();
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
      processedMessageIds: ['msg_already_processed'],
      categories: { lead: true }
    };

    await processEmail(emailData, client, mockDeps);

    // Should return early BEFORE marking as processed or calling API
    expect(mockStore.addProcessedMessage).not.toHaveBeenCalled();
    expect(mockGemini.analyzeEmailWithContext).not.toHaveBeenCalled();
    expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
  });
});
