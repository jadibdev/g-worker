import { vi, describe, it, expect, beforeEach } from 'vitest';
import { EventEmitter } from 'events';

// Pre-set NODE_ENV to prevent server auto-listening during import
process.env.NODE_ENV = 'test';

import { handlePubSubNotification, scanInbox, server, services } from '../index.js';

describe('Gmail Worker - Launch Gates & Webhook Authorization Integration Tests', () => {
  let mockStore;
  let mockGmail;
  let mockGemini;
  let mockCabinet;
  let mockDeps;

  beforeEach(() => {
    vi.clearAllMocks();

    mockStore = {
      updateHeartbeat: vi.fn().mockResolvedValue(undefined),
      getClient: vi.fn(),
      getActiveClients: vi.fn(),
      addProcessedMessage: vi.fn(),
      addActivity: vi.fn(),
      addPendingDraft: vi.fn(),
      incrementAnalytics: vi.fn(),
      updateWatchStatus: vi.fn(),
      deletePendingDraft: vi.fn(),
      getFilesFromRegistry: vi.fn().mockResolvedValue([])
    };

    mockGmail = {
      users: {
        drafts: {
          create: vi.fn().mockResolvedValue({ data: { id: 'draft_123' } }),
          get: vi.fn().mockResolvedValue({ data: { id: 'draft_123' } })
        },
        threads: {
          get: vi.fn().mockResolvedValue({ data: { messages: [] } })
        },
        history: {
          list: vi.fn().mockResolvedValue({
            data: {
              historyId: '99999',
              history: [
                {
                  messagesAdded: [{ message: { id: 'msg_webhook_1' } }]
                }
              ]
            }
          })
        },
        messages: {
          get: vi.fn().mockResolvedValue({
            data: {
              id: 'msg_webhook_1',
              threadId: 'thread_1',
              labelIds: ['INBOX'],
              payload: {
                headers: [
                  { name: 'Subject', value: 'Incoming Work Request' },
                  { name: 'From', value: 'sender@external.com' }
                ]
              }
            }
          }),
          list: vi.fn().mockResolvedValue({
            data: {
              messages: [{ id: 'msg_webhook_1', threadId: 'thread_1' }]
            }
          }),
          watch: vi.fn().mockResolvedValue({
            data: { historyId: '12345', expiration: Date.now() + 86400000 }
          })
        }
      }
    };

    mockGemini = {
      triageEmail: vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'Interested'
      }),
      draftEmailWithContext: vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        confidenceLevel: 'HIGH',
        draftResponse: 'Thank you for reaching out!',
        attachment_uuids: []
      }),
      evaluateDraft: vi.fn().mockResolvedValue({
        cleared: true
      })
    };

    mockCabinet = {
      downloadFile: vi.fn().mockResolvedValue(Buffer.from('test file content'))
    };

    mockDeps = {
      store: mockStore,
      gmail: mockGmail,
      gemini: mockGemini,
      cabinet: mockCabinet
    };

    // The HTTP handlers take no deps; point the worker's module-level services
    // at the same fakes so no test needs config, credentials or a real store.
    services.setServices({ config: {}, store: mockStore, cabinet: mockCabinet, ai: mockGemini });
  });

  describe('Three Allowlists Sync: Webhook & Notification Refusal for Pending Users', () => {
    it('refuses to process pubsub notification if user status is pending_approval', async () => {
      const pendingClient = {
        id: 'pending_user@example.com',
        email: 'pending_user@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'pending_approval',
        workerActive: true,
        historyId: '1000'
      };

      const notificationData = {
        emailAddress: 'pending_user@example.com',
        historyId: '1005'
      };

      await handlePubSubNotification(notificationData, pendingClient, mockDeps);

      // Should refuse immediately: No heartbeat update, no Gmail history calls, no drafts created
      expect(mockStore.updateHeartbeat).not.toHaveBeenCalled();
      expect(mockGmail.users.history.list).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });

    it('refuses to process scanInbox if user status is pending_approval', async () => {
      mockStore.getClient.mockResolvedValue({
        id: 'pending_user@example.com',
        email: 'pending_user@example.com',
        refreshToken: 'valid_token',
        status: 'pending_approval',
        workerActive: true,
        draftsCreated: 0
      });

      await scanInbox('pending_user@example.com', mockDeps);

      // Heartbeat circuit breaker runs first, but scan messages must NOT be fetched
      expect(mockGmail.users.messages.list).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });

    it('processes pubsub notification successfully if user status is approved', async () => {
      const approvedClient = {
        id: 'approved_user@example.com',
        email: 'approved_user@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        historyId: '1000',
        draftsCreated: 0,
        processedMessageIds: []
      };

      const notificationData = {
        emailAddress: 'approved_user@example.com',
        historyId: '1005'
      };

      await handlePubSubNotification(notificationData, approvedClient, mockDeps);

      expect(mockStore.updateHeartbeat).toHaveBeenCalledWith('approved_user@example.com');
      expect(mockGmail.users.history.list).toHaveBeenCalled();
    });

    it('HTTP /webhook endpoint safely skips processing when incoming user is not approved in activeClients', async () => {
      // Simulate HTTP request to /webhook
      const req = new EventEmitter();
      req.method = 'POST';
      req.url = '/webhook';
      req.headers = { host: 'localhost:8080' };

      const res = {
        writeHead: vi.fn(),
        end: vi.fn()
      };

      // Server will call store.getActiveClients() which returns only approved clients
      // Here, activeClients does NOT include pending_user@example.com
      mockStore.getActiveClients.mockResolvedValue([
        { id: 'approved_user@example.com', email: 'approved_user@example.com', status: 'approved' }
      ]);

      const pubsubMessage = {
        message: {
          data: Buffer.from(JSON.stringify({ emailAddress: 'pending_user@example.com', historyId: '1005' })).toString('base64')
        }
      };

      const serverPromise = new Promise((resolve) => {
        res.end.mockImplementation((body) => resolve(body));
      });

      // Dispatch request to server handler
      server.emit('request', req, res);
      req.emit('data', Buffer.from(JSON.stringify(pubsubMessage)));
      req.emit('end');

      await serverPromise;

      expect(res.writeHead).toHaveBeenCalledWith(200, { 'Content-Type': 'text/plain' });
      expect(res.end).toHaveBeenCalledWith('OK');
      // Must not have called history or drafts
      expect(mockGmail.users.history.list).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });
  });

  describe('Trial Expiration State in Webhook & Scanner', () => {
    it('handlePubSubNotification halts safely without throwing when user trial has expired (draftsCreated: 50)', async () => {
      const expiredClient = {
        id: 'expired_user@example.com',
        email: 'expired_user@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        historyId: '1000',
        draftsCreated: 50
      };

      const notificationData = {
        emailAddress: 'expired_user@example.com',
        historyId: '1005'
      };

      await expect(handlePubSubNotification(notificationData, expiredClient, mockDeps)).resolves.not.toThrow();

      expect(mockGmail.users.history.list).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });

    it('scanInbox halts safely without throwing when user trial has expired (draftsCreated: 50)', async () => {
      mockStore.getClient.mockResolvedValue({
        id: 'expired_user@example.com',
        email: 'expired_user@example.com',
        refreshToken: 'valid_token',
        status: 'approved',
        workerActive: true,
        draftsCreated: 50
      });

      await expect(scanInbox('expired_user@example.com', mockDeps)).resolves.not.toThrow();

      expect(mockGmail.users.messages.list).not.toHaveBeenCalled();
      expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
    });
  });
});
