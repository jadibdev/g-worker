import { vi, describe, it, expect, beforeEach } from 'vitest';

// Pre-set NODE_ENV to prevent server listening during import
process.env.NODE_ENV = 'test';

// Import processEmail and draftSchema
import { processEmail } from '../index.js';
import { GmailUtils, parseAttachment, PromptAssembler } from '@g-worker/adk';
import { draftSchema } from '@g-worker/adk/services';

describe('gmail-worker - processEmail integration tests', () => {
  let mockStore;
  let mockGemini;
  let mockGmail;
  let mockCabinet;
  let mockDeps;

  beforeEach(() => {
    vi.clearAllMocks();

    mockStore = {
      acquireMessageLock: vi.fn().mockResolvedValue({ acquired: true, existingDraftId: null, retryCount: 0 }),
      finalizeMessageLock: vi.fn().mockResolvedValue(undefined),
      addActivity: vi.fn(),
      addPendingDraft: vi.fn(),
      incrementAnalytics: vi.fn(),
      getFilesFromRegistry: vi.fn().mockResolvedValue([])
    };

    mockGemini = {
      triageEmail: vi.fn().mockResolvedValue({ isActionable: true, category: 'INQUIRY' }),
      evaluateDraft: vi.fn().mockResolvedValue({ cleared: true }),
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
        },
        messages: {
          modify: vi.fn().mockResolvedValue({})
        }
      }
    };

    mockCabinet = {
      downloadFile: vi.fn(),
      uploadInboundAttachment: vi.fn().mockResolvedValue('gs://mock-bucket/inbound/test.pdf')
    };

    mockDeps = {
      store: mockStore,
      gemini: mockGemini,
      gmail: mockGmail,
      cabinet: mockCabinet
    };
  });

  describe('read state (UNREAD)', () => {
    const client = { id: 'client_xyz', email: 'client@example.com', refreshToken: 'token123', status: 'approved', workerActive: true, draftsCreated: 0, categories: { lead: true } };
    const email = (id) => ({ id, threadId: `thread_${id}`, snippet: 's', payload: { headers: [{ name: 'Subject', value: 'Hello' }, { name: 'From', value: 'Stranger <stranger@example.com>' }] } });
    const strips = async (id, { enforceAllowance, markAsRead, outcome }) => {
      Object.assign(mockStore, {
        chargeTriage: vi.fn().mockResolvedValue(true),
        reserveWorkSlot: vi.fn().mockResolvedValue(true),
        releaseWorkSlot: vi.fn().mockResolvedValue(undefined)
      });
      if (outcome === 'ignore') mockGemini.triageEmail.mockResolvedValue({ category: 'NEWSLETTER', isActionable: false });
      if (outcome === 'amber') mockGemini.draftEmailWithContext.mockResolvedValue({ category: 'LEAD', isActionable: true, confidenceLevel: 'LOW', requirementsMet: false, missingContext: 'Need rates', attachment_uuids: [] });
      mockGmail.users.messages.modify.mockClear();
      const result = await processEmail(email(id), { ...client, markAsRead, processedMessageIds: [] }, { ...mockDeps, enforceAllowance });
      expect(result.action).toBe(outcome);
      return mockGmail.users.messages.modify.mock.calls.length === 1;
    };

    it.each([
      ['hosted, setting off: a draft stays unread', { enforceAllowance: true, markAsRead: false, outcome: 'draft' }, false],
      ['hosted, setting on: a draft is marked read', { enforceAllowance: true, markAsRead: true, outcome: 'draft' }, true],
      ['hosted, setting on: an Amber card is marked read', { enforceAllowance: true, markAsRead: true, outcome: 'amber' }, true],
      ['hosted, setting on: an ignored email stays unread', { enforceAllowance: true, markAsRead: true, outcome: 'ignore' }, false],
      ['self-hosted: everything is marked read, as before', { enforceAllowance: false, markAsRead: false, outcome: 'ignore' }, true]
    ])('%s', async (_name, options, expected) => {
      expect(await strips(`msg_${_name.length}`, options)).toBe(expected);
    });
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

    // Should still complete the lease to avoid double-scans
    expect(mockStore.finalizeMessageLock).toHaveBeenCalledWith('client_xyz', 'msg123', 'completed', undefined);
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

    expect(mockStore.finalizeMessageLock).toHaveBeenCalledWith('client_xyz', 'msg123', 'completed', undefined);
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
          { name: 'From', value: 'Sam <client@example.com>' }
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

    expect(mockStore.finalizeMessageLock).toHaveBeenCalledWith('client_xyz', 'msg123', 'completed', undefined);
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
    expect(mockStore.acquireMessageLock).not.toHaveBeenCalled();
    expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
    expect(mockGmail.users.drafts.create).not.toHaveBeenCalled();
  });

    describe('Admission (ALLOWED_EMAILS + listActiveClients; no gate in processEmail)', () => {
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

  describe('No trial limit', () => {
    const leadEmail = (id) => ({
      id: `msg_${id}`,
      threadId: `thread_${id}`,
      snippet: 'Inquiry from lead',
      payload: {
        headers: [
          { name: 'Subject', value: 'Lead Inquiry' },
          { name: 'From', value: 'lead@example.com' }
        ]
      }
    });

    beforeEach(() => {
      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'Interested in services'
      });
      mockGemini.evaluateDraft = vi.fn().mockResolvedValue({ cleared: true });
    });

    it.each([50, 750])('still drafts for an approved client with draftsCreated = %i', async (draftsCreated) => {
      const client = {
        id: `user_drafts_${draftsCreated}`,
        email: `drafts${draftsCreated}@example.com`,
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        draftsCreated,
        processedMessageIds: []
      };

      await processEmail(leadEmail(`drafts_${draftsCreated}`), client, mockDeps);

      expect(mockGemini.draftEmailWithContext).toHaveBeenCalledTimes(1);
      expect(mockGmail.users.drafts.create).toHaveBeenCalledTimes(1);
    });

    it('ignores a legacy trialStartedAt older than 14 days', async () => {
      const client = {
        id: 'user_old_trial_field',
        email: 'old@example.com',
        refreshToken: 'valid_refresh_token',
        status: 'approved',
        workerActive: true,
        draftsCreated: 10,
        trialStartedAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString(),
        processedMessageIds: []
      };

      await processEmail(leadEmail('old_trial_field'), client, mockDeps);

      expect(mockGmail.users.drafts.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('Inbound Attachment Processing', () => {
    it('skips attachments > 5MB and marks extractionFailed = true without downloading', async () => {
      const emailData = {
        id: 'msg_large_att',
        threadId: 'thread_large_att',
        snippet: 'Email with large attachment',
        payload: {
          headers: [
            { name: 'Subject', value: 'Large File Review' },
            { name: 'From', value: 'Prospect <prospect@example.com>' }
          ],
          parts: [
            {
              filename: 'huge_contract.pdf',
              mimeType: 'application/pdf',
              body: {
                attachmentId: 'att_large_1',
                size: 6 * 1024 * 1024 // 6MB > 5MB limit
              }
            }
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

      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'Interested in review'
      });

      const mockDownload = vi.fn();
      const mockUpload = vi.fn();
      const mockParse = vi.fn();

      const downloadSpy = vi.spyOn(GmailUtils, 'downloadAttachment').mockImplementation(mockDownload);
      mockCabinet.uploadInboundAttachment = mockUpload;
      mockDeps.downloadAttachment = mockDownload;
      mockDeps.parseAttachment = mockParse;

      const assembleSpy = vi.spyOn(PromptAssembler, 'assemble');

      await processEmail(emailData, client, mockDeps);

      // Verify download, upload, and parse were NOT called for >5MB file
      expect(mockDownload).not.toHaveBeenCalled();
      expect(downloadSpy).not.toHaveBeenCalled();
      expect(mockUpload).not.toHaveBeenCalled();
      expect(mockParse).not.toHaveBeenCalled();

      // Verify PromptAssembler received the attachment with extractionFailed = true and placeholder notice
      expect(assembleSpy).toHaveBeenCalledTimes(1);
      const passedAttachments = assembleSpy.mock.calls[0][0].email.attachments;
      expect(passedAttachments).toHaveLength(1);
      expect(passedAttachments[0].filename).toBe('huge_contract.pdf');
      expect(passedAttachments[0].extractionFailed).toBe(true);
      expect(passedAttachments[0].extractedText).toBe('[Attached: huge_contract.pdf - too large to process]');

      // Verify draft email prompt contains the placeholder
      expect(mockGemini.draftEmailWithContext).toHaveBeenCalledTimes(1);
      const promptText = mockGemini.draftEmailWithContext.mock.calls[0][0];
      expect(promptText).toContain('[Attached: huge_contract.pdf - too large to process]');
    });

    it('enforces the 8000 character total budget limit across multiple attachments', async () => {
      const emailData = {
        id: 'msg_multi_att',
        threadId: 'thread_multi_att',
        snippet: 'Email with 3 attachments',
        payload: {
          headers: [
            { name: 'Subject', value: 'Multi File RFP' },
            { name: 'From', value: 'Stranger <stranger@example.com>' }
          ],
          parts: [
            {
              filename: 'doc1.pdf',
              mimeType: 'application/pdf',
              body: { attachmentId: 'att_1', size: 1024 }
            },
            {
              filename: 'doc2.pdf',
              mimeType: 'application/pdf',
              body: { attachmentId: 'att_2', size: 1024 }
            },
            {
              filename: 'doc3.pdf',
              mimeType: 'application/pdf',
              body: { attachmentId: 'att_3', size: 1024 }
            }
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

      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'RFP Proposal'
      });

      const mockDownload = vi.fn().mockImplementation((g, msgId, attId) => {
        return Buffer.from(`buffer_for_${attId}`);
      });
      const mockUpload = vi.fn().mockResolvedValue('gs://bucket/inbound/file');

      // Attachment 1 returns 5,000 characters
      // Attachment 2 returns 4,000 characters (remaining budget is 8000 - 5000 = 3000, so it slices to 3000)
      // Attachment 3 is evaluated when totalExtractedLength == 8000, so budget exceeded
      const text1 = 'A'.repeat(5000);
      const text2 = 'B'.repeat(4000);
      const text3 = 'C'.repeat(2000);

      const mockParse = vi.fn()
        .mockResolvedValueOnce(text1)
        .mockResolvedValueOnce(text2)
        .mockResolvedValueOnce(text3);

      vi.spyOn(GmailUtils, 'downloadAttachment').mockImplementation(mockDownload);
      mockCabinet.uploadInboundAttachment = mockUpload;
      mockDeps.downloadAttachment = mockDownload;
      mockDeps.parseAttachment = mockParse;

      const assembleSpy = vi.spyOn(PromptAssembler, 'assemble');

      await processEmail(emailData, client, mockDeps);

      expect(mockDownload).toHaveBeenCalledTimes(3);
      expect(mockUpload).toHaveBeenCalledTimes(3);
      expect(mockParse).toHaveBeenCalledTimes(3);

      expect(assembleSpy).toHaveBeenCalledTimes(1);
      const passedAttachments = assembleSpy.mock.calls[0][0].email.attachments;
      expect(passedAttachments).toHaveLength(3);

      // 1st attachment has full 5000 characters
      expect(passedAttachments[0].extractedText).toBe(text1);

      // 2nd attachment is sliced to remaining 3000 chars + notice
      const expectedDoc2 = 'B'.repeat(3000) + '\n...[TOTAL ATTACHMENT BUDGET EXCEEDED]';
      expect(passedAttachments[1].extractedText).toBe(expectedDoc2);

      // 3rd attachment hit the budget limit completely
      expect(passedAttachments[2].extractedText).toBe('...[TOTAL ATTACHMENT BUDGET EXCEEDED]');

      // Verify prompt contains expected texts
      const promptText = mockGemini.draftEmailWithContext.mock.calls[0][0];
      expect(promptText).toContain('...[TOTAL ATTACHMENT BUDGET EXCEEDED]');
      expect(promptText).toContain('B'.repeat(3000));
    });

    it('hosted: only the first 3 attachments may reach the OCR model call; self-hosted: all of them', async () => {
      const parts = [1, 2, 3, 4, 5].map((n) => ({
        filename: `scan${n}.pdf`,
        mimeType: 'application/pdf',
        body: { attachmentId: `att_${n}`, size: 1024 }
      }));
      const makeEmail = (id) => ({
        id,
        threadId: `thread_${id}`,
        snippet: 'Five scanned PDFs',
        payload: { headers: [{ name: 'Subject', value: 'Scans' }, { name: 'From', value: 'Stranger <stranger@example.com>' }], parts }
      });
      const client = { id: 'client_xyz', email: 'client@example.com', refreshToken: 'token123', status: 'approved', workerActive: true, draftsCreated: 0, processedMessageIds: [], categories: { lead: true } };
      mockGemini.triageEmail = vi.fn().mockResolvedValue({ category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'x' });
      Object.assign(mockStore, {
        chargeTriage: vi.fn().mockResolvedValue(true),
        reserveWorkSlot: vi.fn().mockResolvedValue(true),
        releaseWorkSlot: vi.fn().mockResolvedValue(undefined)
      });
      const run = async (id, enforceAllowance) => {
        const parse = vi.fn().mockResolvedValue('text');
        await processEmail(makeEmail(id), { ...client, processedMessageIds: [] }, {
          ...mockDeps,
          enforceAllowance,
          downloadAttachment: vi.fn().mockResolvedValue(Buffer.from('x')),
          parseAttachment: parse
        });
        return parse.mock.calls.map((call) => Boolean(call[2].ai));
      };

      expect(await run('msg_hosted', true)).toEqual([true, true, true, false, false]);
      expect(await run('msg_self', false)).toEqual([true, true, true, true, true]);
    });

    it('hosted: parses attachments without storing them; self-hosted stores them', async () => {
      const parts = [{ filename: 'brief.txt', mimeType: 'text/plain', body: { attachmentId: 'att_1', size: 10 } }];
      const client = { id: 'client_xyz', email: 'client@example.com', refreshToken: 'token123', status: 'approved', workerActive: true, draftsCreated: 0, categories: { lead: true } };
      mockGemini.triageEmail = vi.fn().mockResolvedValue({ category: 'LEAD', isActionable: true, priority: 'HIGH', senderIntent: 'x' });
      Object.assign(mockStore, {
        chargeTriage: vi.fn().mockResolvedValue(true),
        reserveWorkSlot: vi.fn().mockResolvedValue(true),
        releaseWorkSlot: vi.fn().mockResolvedValue(undefined)
      });
      const run = async (id, enforceAllowance) => {
        mockCabinet.uploadInboundAttachment.mockClear();
        const parse = vi.fn().mockResolvedValue('the brief');
        const email = { id, threadId: `thread_${id}`, snippet: 's', payload: { headers: [{ name: 'Subject', value: 'Brief' }, { name: 'From', value: 'Stranger <stranger@example.com>' }], parts } };
        await processEmail(email, { ...client, processedMessageIds: [] }, {
          ...mockDeps,
          enforceAllowance,
          downloadAttachment: vi.fn().mockResolvedValue(Buffer.from('x')),
          parseAttachment: parse
        });
        expect(parse).toHaveBeenCalledTimes(1);
        return mockCabinet.uploadInboundAttachment.mock.calls.length;
      };

      expect(await run('msg_hosted', true)).toBe(0);
      expect(await run('msg_self', false)).toBe(1);
    });

    it('does NOT trigger attachment downloads or parsing when email is triaged out as non-actionable', async () => {
      const emailData = {
        id: 'msg_spam_att',
        threadId: 'thread_spam_att',
        snippet: 'Spam email with attachment',
        payload: {
          headers: [
            { name: 'Subject', value: 'Special Offer Newsletter' },
            { name: 'From', value: 'Spam <spam@spammer.com>' }
          ],
          parts: [
            {
              filename: 'flyer.pdf',
              mimeType: 'application/pdf',
              body: { attachmentId: 'att_spam', size: 1024 }
            }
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

      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'SPAM',
        isActionable: false,
        priority: 'LOW',
        senderIntent: 'Marketing newsletter'
      });

      const mockDownload = vi.fn();
      const mockUpload = vi.fn();
      const mockParse = vi.fn();

      const downloadSpy = vi.spyOn(GmailUtils, 'downloadAttachment').mockImplementation(mockDownload);
      mockCabinet.uploadInboundAttachment = mockUpload;
      mockDeps.downloadAttachment = mockDownload;
      mockDeps.parseAttachment = mockParse;

      await processEmail(emailData, client, mockDeps);

      // Triage was called
      expect(mockGemini.triageEmail).toHaveBeenCalledTimes(1);

      // But NO attachment operations were performed
      expect(mockDownload).not.toHaveBeenCalled();
      expect(downloadSpy).not.toHaveBeenCalled();
      expect(mockUpload).not.toHaveBeenCalled();
      expect(mockParse).not.toHaveBeenCalled();

      // And no drafting occurred
      expect(mockGemini.draftEmailWithContext).not.toHaveBeenCalled();
    });

    it('handles download/parse error gracefully by setting extractionFailed = true', async () => {
      const emailData = {
        id: 'msg_err_att',
        threadId: 'thread_err_att',
        snippet: 'Email with corrupted attachment',
        payload: {
          headers: [
            { name: 'Subject', value: 'Corrupt File' },
            { name: 'From', value: 'Partner <partner@example.com>' }
          ],
          parts: [
            {
              filename: 'corrupted.pdf',
              mimeType: 'application/pdf',
              body: { attachmentId: 'att_corrupt', size: 2048 }
            }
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

      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'Contract review'
      });

      const mockDownload = vi.fn().mockResolvedValue(Buffer.from('corrupt data'));
      const mockUpload = vi.fn().mockResolvedValue('gs://bucket/inbound/corrupted.pdf');
      const mockParse = vi.fn().mockRejectedValue(new Error('Corrupt PDF stream'));

      vi.spyOn(GmailUtils, 'downloadAttachment').mockImplementation(mockDownload);
      mockCabinet.uploadInboundAttachment = mockUpload;
      mockDeps.downloadAttachment = mockDownload;
      mockDeps.parseAttachment = mockParse;

      const assembleSpy = vi.spyOn(PromptAssembler, 'assemble');

      await expect(processEmail(emailData, client, mockDeps)).resolves.not.toThrow();

      expect(assembleSpy).toHaveBeenCalledTimes(1);
      const passedAttachments = assembleSpy.mock.calls[0][0].email.attachments;
      expect(passedAttachments[0].extractionFailed).toBe(true);

      // Verify the prompt rendered the fallback unextractable notice
      const promptText = mockGemini.draftEmailWithContext.mock.calls[0][0];
      expect(promptText).toContain('[Attached: corrupted.pdf - WARNING: The file is corrupted, unreadable, or a scanned image. The text is completely blank. Do NOT say the file was not attached. Tell the sender the file was attached but unreadable.]');
    });

    it('passes inlineData directly to downloadAttachment when available', async () => {
      const inlineBase64 = Buffer.from('inline text content').toString('base64url');
      const emailData = {
        id: 'msg_inline_att',
        threadId: 'thread_inline_att',
        snippet: 'Email with inline attachment',
        payload: {
          headers: [
            { name: 'Subject', value: 'Inline File' },
            { name: 'From', value: 'Lead <lead@example.com>' }
          ],
          parts: [
            {
              filename: 'inline.txt',
              mimeType: 'text/plain',
              body: {
                attachmentId: 'att_inline_1',
                size: 50,
                data: inlineBase64
              }
            }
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

      mockGemini.triageEmail = vi.fn().mockResolvedValue({
        category: 'LEAD',
        isActionable: true,
        priority: 'HIGH',
        senderIntent: 'Interested'
      });

      const mockDownload = vi.fn().mockResolvedValue(Buffer.from('inline text content'));
      const mockUpload = vi.fn().mockResolvedValue('gs://bucket/inbound/inline.txt');
      const mockParse = vi.fn().mockResolvedValue('inline text content');

      vi.spyOn(GmailUtils, 'downloadAttachment').mockImplementation(mockDownload);
      mockCabinet.uploadInboundAttachment = mockUpload;
      mockDeps.downloadAttachment = mockDownload;
      mockDeps.parseAttachment = mockParse;

      await processEmail(emailData, client, mockDeps);

      expect(mockDownload).toHaveBeenCalledWith(
        expect.anything(),
        'msg_inline_att',
        'att_inline_1',
        inlineBase64
      );
      expect(mockUpload).toHaveBeenCalledWith(
        'client_xyz',
        'msg_inline_att',
        'inline.txt',
        Buffer.from('inline text content'),
        'text/plain'
      );
    });
  });

  describe('Lease lock and terminal commit (old spec §7.3 steps 1 and 3)', () => {
    const emailData = {
      id: 'msg_lock',
      threadId: 'thread_lock',
      snippet: 'Inquiry from lead',
      payload: {
        headers: [
          { name: 'Subject', value: 'Lead Inquiry' },
          { name: 'From', value: 'Lead <lead@example.com>' }
        ]
      }
    };
    const makeClient = () => ({
      id: 'client_xyz',
      email: 'client@example.com',
      refreshToken: 'token123',
      status: 'approved',
      workerActive: true,
      draftsCreated: 0,
      processedMessageIds: []
    });

    it('does nothing when the lease is not acquired', async () => {
      mockStore.acquireMessageLock.mockResolvedValue({ acquired: false, existingDraftId: null, retryCount: 0 });

      await processEmail(emailData, makeClient(), mockDeps);

      expect(mockGemini.triageEmail).not.toHaveBeenCalled();
      expect(mockGmail.users.messages.modify).not.toHaveBeenCalled();
      expect(mockStore.finalizeMessageLock).not.toHaveBeenCalled();
    });

    it('accepts a boolean lock result from older mocks', async () => {
      mockStore.acquireMessageLock.mockResolvedValue(false);
      await processEmail(emailData, makeClient(), mockDeps);
      expect(mockGemini.triageEmail).not.toHaveBeenCalled();
    });

    it('strips UNREAD and completes the lease only after the draft is stored', async () => {
      const order = [];
      mockStore.addActivity.mockImplementation(async () => { order.push('addActivity'); });
      mockGmail.users.messages.modify.mockImplementation(async () => { order.push('stripUnread'); return {}; });
      mockStore.finalizeMessageLock.mockImplementation(async (...args) => { order.push(['finalize', ...args]); });

      await processEmail(emailData, makeClient(), mockDeps);

      expect(mockGmail.users.drafts.create).toHaveBeenCalledTimes(1);
      expect(order).toEqual(['addActivity', 'stripUnread', ['finalize', 'client_xyz', 'msg_lock', 'completed', undefined]]);
      expect(mockGmail.users.messages.modify).toHaveBeenCalledWith({
        userId: 'me',
        id: 'msg_lock',
        requestBody: { removeLabelIds: ['UNREAD'] }
      });
    });

    it('completes the lease for a non-actionable email too', async () => {
      mockGemini.triageEmail.mockResolvedValue({ isActionable: false, category: 'NEWSLETTER' });

      await processEmail(emailData, makeClient(), mockDeps);

      expect(mockGmail.users.messages.modify).toHaveBeenCalledTimes(1);
      expect(mockStore.finalizeMessageLock).toHaveBeenCalledWith('client_xyz', 'msg_lock', 'completed', undefined);
    });

    it('on an error marks the lease failed, keeps UNREAD and rethrows', async () => {
      mockStore.addPendingDraft.mockRejectedValue(new Error('connection reset'));

      await expect(processEmail(emailData, makeClient(), mockDeps)).rejects.toThrow('connection reset');

      expect(mockGmail.users.drafts.create).toHaveBeenCalledTimes(1);
      expect(mockStore.finalizeMessageLock).toHaveBeenCalledTimes(1);
      expect(mockStore.finalizeMessageLock).toHaveBeenCalledWith('client_xyz', 'msg_lock', 'failed', 'connection reset');
      expect(mockGmail.users.messages.modify).not.toHaveBeenCalled();
    });

    it('rethrows the pipeline error even when marking the lease failed also fails', async () => {
      mockGemini.triageEmail.mockRejectedValue(new Error('model down'));
      mockStore.finalizeMessageLock.mockRejectedValue(new Error('db down'));

      await expect(processEmail(emailData, makeClient(), mockDeps)).rejects.toThrow('model down');
      expect(mockGmail.users.messages.modify).not.toHaveBeenCalled();
    });

    it('against MemoryStore: a completed message is listed as processed and not reacquired', async () => {
      const { MemoryStore } = await import('@g-worker/adk/services');
      const store = new MemoryStore();
      await store.saveClient('client_xyz', { email: 'client@example.com', status: 'approved' });

      await processEmail(emailData, makeClient(), { ...mockDeps, store });

      expect((await store.getClientFull('client_xyz')).processedMessageIds).toEqual(['msg_lock']);
      expect((await store.acquireMessageLock('client_xyz', 'msg_lock')).acquired).toBe(false);
    });

    it('against MemoryStore: a failed run leaves the message reclaimable', async () => {
      const { MemoryStore } = await import('@g-worker/adk/services');
      const store = new MemoryStore();
      await store.saveClient('client_xyz', { email: 'client@example.com', status: 'approved' });
      mockGemini.triageEmail.mockRejectedValue(new Error('model down'));

      await expect(processEmail(emailData, makeClient(), { ...mockDeps, store })).rejects.toThrow('model down');

      expect((await store.getClientFull('client_xyz')).processedMessageIds).toEqual([]);
      expect(await store.acquireMessageLock('client_xyz', 'msg_lock')).toEqual({ acquired: true, existingDraftId: null, retryCount: 1 });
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
