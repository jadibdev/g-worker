import { describe, it, expect } from 'vitest';
import { getBodyText, extractEmail, extractName, makeEmail, getMimeType } from '../src/utils/gmailUtils.js';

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
});
