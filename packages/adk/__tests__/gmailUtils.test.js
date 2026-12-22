import { describe, it, expect, vi } from 'vitest';
import { getBodyText, extractEmail, extractName, makeEmail, getMimeType, downloadAttachment, getAttachments, isAutomated } from '../src/utils/gmailUtils.js';

describe('isAutomated', () => {
  const mail = (from, extra = {}) => [{ name: 'From', value: from }, ...Object.entries(extra).map(([name, value]) => ({ name, value }))];

  it.each([
    ['a no-reply sender', mail('Glassdoor <noreply@glassdoor.com>')],
    ['a prefixed no-reply sender', mail('LinkedIn <jobalerts-noreply@linkedin.com>')],
    ['do-not-reply', mail('do-not-reply@bank.example')],
    ['donotreply', mail('donotreply@bank.example')],
    ['a notification sender', mail('GitHub <notifications@github.com>')],
    ['a mailing', mail('News <hello@shop.example>', { 'List-Unsubscribe': '<https://shop.example/u>' })],
    ['bulk precedence, any header case', mail('hello@shop.example', { precedence: 'bulk' })],
    ['an out-of-office reply', mail('dana@client.example', { 'Auto-Submitted': 'auto-replied' })],
  ])('yes: %s', (_name, headers) => expect(isAutomated(headers)).toBe(true));

  it.each([
    ['a person', mail('Dana <dana@client.example>')],
    ['a person whose name looks similar', mail('noreen@client.example')],
    ['a calendar invitation', mail('dana@client.example', { 'Auto-Submitted': 'auto-generated' })],
    ['a customer writing to a Google Group address', mail('dana@client.example', { 'X-Google-Group-Id': '1', Precedence: 'list', 'List-Unsubscribe': '<x>' })],
    ['a website contact form', mail('Forms <no-reply@forms.example>', { 'Reply-To': 'Dana <dana@client.example>' })],
    ['no headers', []],
  ])('no: %s', (_name, headers) => expect(isAutomated(headers)).toBe(false));
});

describe('gmailUtils', () => {
  describe('getMimeType', () => {
    it('returns correct mime type for supported extensions', () => {
      expect(getMimeType('document.pdf')).toBe('application/pdf');
      expect(getMimeType('file.doc')).toBe('application/msword');
      expect(getMimeType('letter.docx')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      expect(getMimeType('note.txt')).toBe('text/plain');
      expect(getMimeType('image.png')).toBe('image/png');
      expect(getMimeType('photo.jpg')).toBe('image/jpeg');
      expect(getMimeType('photo.jpeg')).toBe('image/jpeg');
    });

    it('returns default fallback mime type for unknown extensions', () => {
      expect(getMimeType('file.xyz')).toBe('application/octet-stream');
      expect(getMimeType('no_extension')).toBe('application/octet-stream');
    });
  });

  describe('extractEmail', () => {
    it('extracts email address from From header format', () => {
      expect(extractEmail('John Doe <john.doe@example.com>')).toBe('john.doe@example.com');
      expect(extractEmail('jane.doe@example.com')).toBe('jane.doe@example.com');
      expect(extractEmail('<only-email@example.com>')).toBe('only-email@example.com');
    });

    it('returns lowercased email address', () => {
      expect(extractEmail('Jane Doe <JANE.DOE@example.com>')).toBe('jane.doe@example.com');
    });
  });

  describe('extractName', () => {
    it('extracts display name from From header format', () => {
      expect(extractName('John Doe <john@example.com>')).toBe('John Doe');
      expect(extractName('   John Doe    <john@example.com>')).toBe('John Doe');
    });

    it('falls back to email address if no name is available', () => {
      expect(extractName('john@example.com')).toBe('john@example.com');
      expect(extractName('<john@example.com>')).toBe('john@example.com');
    });
  });

  describe('getBodyText', () => {
    it('extracts text from plain payload', () => {
      const payload = {
        body: {
          data: Buffer.from('hello world').toString('base64')
        }
      };
      expect(getBodyText(payload)).toBe('hello world');
    });

    it('extracts text from multipart text/plain part', () => {
      const payload = {
        parts: [
          {
            mimeType: 'text/plain',
            body: {
              data: Buffer.from('plain text').toString('base64')
            }
          },
          {
            mimeType: 'text/html',
            body: {
              data: Buffer.from('<html></html>').toString('base64')
            }
          }
        ]
      };
      expect(getBodyText(payload)).toBe('plain text');
    });

    it('recursively extracts text from nested parts', () => {
      const payload = {
        parts: [
          {
            parts: [
              {
                mimeType: 'text/plain',
                body: {
                  data: Buffer.from('nested text').toString('base64')
                }
              }
            ]
          }
        ]
      };
      expect(getBodyText(payload)).toBe('nested text');
    });
  });

  describe('makeEmail', () => {
    it('creates simple base64url email MIME without attachments', () => {
      const email = makeEmail('to@example.com', 'from@example.com', 'Subject Line', 'Hello, this is the body.', '');
      const decoded = Buffer.from(email, 'base64url').toString();
      expect(decoded).toContain('To: to@example.com');
      expect(decoded).toContain('From: from@example.com');
      expect(decoded).toContain('Subject: Subject Line');
      expect(decoded).toContain('Hello, this is the body.');
      expect(decoded).not.toContain('In-Reply-To:');
    });

    it('appends Re: prefix for replies if not present', () => {
      const email = makeEmail('to@example.com', 'from@example.com', 'Hello', 'Replying here.', 'msg-id-123');
      const decoded = Buffer.from(email, 'base64url').toString();
      expect(decoded).toContain('Subject: Re: Hello');
      expect(decoded).toContain('In-Reply-To: msg-id-123');
      expect(decoded).toContain('References: msg-id-123');
    });

    it('includes attachments in multipart format when provided', () => {
      const attachments = [
        {
          filename: 'doc.pdf',
          contentType: 'application/pdf',
          base64Data: 'dGVzdF9wZGY=' // base64 for 'test_pdf'
        }
      ];
      const email = makeEmail('to@example.com', 'from@example.com', 'Attachment Test', 'Attached is a file.', '', attachments);
      const decoded = Buffer.from(email, 'base64url').toString();
      expect(decoded).toContain('Content-Type: multipart/mixed;');
      expect(decoded).toContain('Content-Disposition: attachment; filename="doc.pdf"');
      expect(decoded).toContain('dGVzdF9wZGY=');
    });
  });

  describe('downloadAttachment', () => {
    it('bypasses API call and decodes inlineData directly when provided', async () => {
      const mockGet = vi.fn();
      const mockClient = {
        users: {
          messages: {
            attachments: {
              get: mockGet,
            },
          },
        },
      };

      const originalText = 'This is inline attachment content!';
      const inlineBase64Url = Buffer.from(originalText).toString('base64url');

      const result = await downloadAttachment(mockClient, 'msg-123', 'att-456', inlineBase64Url);

      expect(mockGet).not.toHaveBeenCalled();
      expect(Buffer.isBuffer(result)).toBe(true);
      expect(result.toString('utf-8')).toBe(originalText);
    });

    it('correctly decodes base64url characters (- and _) in inlineData', async () => {
      const mockClient = {
        users: {
          messages: {
            attachments: {
              get: vi.fn(),
            },
          },
        },
      };

      // 0xfb, 0xff, 0xbf encodes to "+/+/" in standard base64 and "-_-_" in base64url
      const rawBytes = Buffer.from([0xfb, 0xff, 0xbf]);
      const base64UrlData = '-_-_';

      const result = await downloadAttachment(mockClient, 'msg-123', 'att-456', base64UrlData);

      expect(Buffer.isBuffer(result)).toBe(true);
      expect(result).toEqual(rawBytes);
    });

    it('fetches attachment via Gmail API when inlineData is absent', async () => {
      const originalText = 'Content fetched via Gmail API';
      const apiBase64Url = Buffer.from(originalText).toString('base64url');
      const mockGet = vi.fn().mockResolvedValue({
        data: {
          data: apiBase64Url,
          size: 100,
        },
      });
      const mockClient = {
        users: {
          messages: {
            attachments: {
              get: mockGet,
            },
          },
        },
      };

      const result = await downloadAttachment(mockClient, 'msg-abc', 'att-xyz');

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockGet).toHaveBeenCalledWith({
        userId: 'me',
        messageId: 'msg-abc',
        id: 'att-xyz',
      });
      expect(Buffer.isBuffer(result)).toBe(true);
      expect(result.toString('utf-8')).toBe(originalText);
    });

    it('fetches attachment via Gmail API when inlineData is explicitly null', async () => {
      const originalText = 'Explicit null inlineData test';
      const apiBase64Url = Buffer.from(originalText).toString('base64url');
      const mockGet = vi.fn().mockResolvedValue({
        data: {
          data: apiBase64Url,
        },
      });
      const mockClient = {
        users: {
          messages: {
            attachments: {
              get: mockGet,
            },
          },
        },
      };

      const result = await downloadAttachment(mockClient, 'msg-1', 'att-1', null);

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(mockGet).toHaveBeenCalledWith({
        userId: 'me',
        messageId: 'msg-1',
        id: 'att-1',
      });
      expect(result.toString('utf-8')).toBe(originalText);
    });

    it('correctly decodes base64url characters (- and _) from API response', async () => {
      const rawBytes = Buffer.from([0xfb, 0xff, 0xbf]);
      const mockGet = vi.fn().mockResolvedValue({
        data: {
          data: '-_-_',
        },
      });
      const mockClient = {
        users: {
          messages: {
            attachments: {
              get: mockGet,
            },
          },
        },
      };

      const result = await downloadAttachment(mockClient, 'msg-1', 'att-1');

      expect(result).toEqual(rawBytes);
    });

    it('returns empty Buffer when API response data is empty or missing', async () => {
      const mockGet = vi.fn().mockResolvedValue({
        data: {},
      });
      const mockClient = {
        users: {
          messages: {
            attachments: {
              get: mockGet,
            },
          },
        },
      };

      const result = await downloadAttachment(mockClient, 'msg-1', 'att-1');

      expect(Buffer.isBuffer(result)).toBe(true);
      expect(result.length).toBe(0);
    });

    it('propagates error when Gmail API fails', async () => {
      const mockGet = vi.fn().mockRejectedValue(new Error('Gmail API network timeout'));
      const mockClient = {
        users: {
          messages: {
            attachments: {
              get: mockGet,
            },
          },
        },
      };

      await expect(downloadAttachment(mockClient, 'msg-fail', 'att-fail')).rejects.toThrow(
        'Gmail API network timeout'
      );
    });
  });

  describe('getAttachments', () => {
    it('returns attachments with filename, mimeType, attachmentId, size, and inlineData', () => {
      const payload = {
        parts: [
          {
            filename: 'document.pdf',
            mimeType: 'application/pdf',
            body: {
              attachmentId: 'att_123',
              size: 2048,
              data: 'base64_data_here'
            }
          },
          {
            filename: '',
            mimeType: 'text/plain',
            body: {
              size: 100,
              data: 'body_text'
            }
          },
          {
            parts: [
              {
                filename: 'nested.png',
                mimeType: 'image/png',
                body: {
                  attachmentId: 'att_456',
                  size: 4096
                }
              }
            ]
          }
        ]
      };

      const result = getAttachments(payload);
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        filename: 'document.pdf',
        mimeType: 'application/pdf',
        attachmentId: 'att_123',
        size: 2048,
        inlineData: 'base64_data_here'
      });
      expect(result[1]).toEqual({
        filename: 'nested.png',
        mimeType: 'image/png',
        attachmentId: 'att_456',
        size: 4096,
        inlineData: undefined
      });
    });

    it('returns empty array when payload has no parts', () => {
      expect(getAttachments({})).toEqual([]);
      expect(getAttachments({ parts: [] })).toEqual([]);
    });
  });
});
