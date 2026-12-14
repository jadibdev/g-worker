import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  parseAttachment,
  truncateText,
  MAX_ATTACHMENT_TEXT_LENGTH,
  TRUNCATION_SUFFIX
} from '../src/utils/attachmentParser.js';

const { mockPdfParse } = vi.hoisted(() => {
  const mockPdfParse = vi.fn();
  return { mockPdfParse };
});

vi.mock('pdf-parse/lib/pdf-parse.js', () => {
  return {
    default: mockPdfParse
  };
});

describe('attachmentParser', () => {
  beforeEach(() => {
    mockPdfParse.mockReset();
    mockPdfParse.mockImplementation(async () => {
      return { text: 'Default mocked PDF text' };
    });
  });

  describe('truncateText utility and constants', () => {
    it('defines correct truncation limit and suffix', () => {
      expect(MAX_ATTACHMENT_TEXT_LENGTH).toBe(5000);
      expect(TRUNCATION_SUFFIX).toBe('...[TRUNCATED FOR LENGTH]');
    });

    it('returns empty string if input is not a string', () => {
      expect(truncateText(null)).toBe('');
      expect(truncateText(undefined)).toBe('');
      expect(truncateText(123)).toBe('');
    });

    it('does not truncate text within 5,000 characters', () => {
      const shortText = 'Hello world';
      expect(truncateText(shortText)).toBe(shortText);

      const exactLimit = 'A'.repeat(5000);
      expect(truncateText(exactLimit)).toBe(exactLimit);
      expect(truncateText(exactLimit).length).toBe(5000);
    });

    it('truncates text exceeding 5,000 characters and appends suffix', () => {
      const longText = 'B'.repeat(5005);
      const truncated = truncateText(longText);
      expect(truncated).toBe('B'.repeat(5000) + '...[TRUNCATED FOR LENGTH]');
      expect(truncated.length).toBe(5000 + '...[TRUNCATED FOR LENGTH]'.length);
    });
  });

  describe('plain text extraction (text/plain)', () => {
    it('extracts raw text from utf-8 buffer', async () => {
      const content = 'Hello, this is a plain text attachment.\nLine 2.\nLine 3.';
      const buffer = Buffer.from(content, 'utf-8');
      const result = await parseAttachment(buffer, 'text/plain');
      expect(result).toBe(content);
    });

    it('extracts multi-byte unicode characters correctly', async () => {
      const content = 'Plain text with emoji 🚀 and accents: é, ü, ñ, 漢字';
      const buffer = Buffer.from(content, 'utf-8');
      const result = await parseAttachment(buffer, 'text/plain');
      expect(result).toBe(content);
    });

    it('handles empty text buffer', async () => {
      const buffer = Buffer.from('', 'utf-8');
      const result = await parseAttachment(buffer, 'text/plain');
      expect(result).toBe('');
    });

    it('handles MIME type parameters and uppercase (e.g. TEXT/PLAIN; charset=utf-8)', async () => {
      const content = 'Case insensitive MIME type test';
      const buffer = Buffer.from(content, 'utf-8');
      const result = await parseAttachment(buffer, 'TEXT/PLAIN; charset=utf-8');
      expect(result).toBe(content);
    });

    it('enforces 5,000 character limit on plain text attachments', async () => {
      const prefix = 'X'.repeat(5000);
      const overflow = 'Y'.repeat(2000);
      const longContent = prefix + overflow;
      const buffer = Buffer.from(longContent, 'utf-8');
      const result = await parseAttachment(buffer, 'text/plain');

      expect(result.length).toBe(5000 + TRUNCATION_SUFFIX.length);
      expect(result).toBe(prefix + TRUNCATION_SUFFIX);
      expect(result.endsWith('...[TRUNCATED FOR LENGTH]')).toBe(true);
    });
  });

  describe('CSV extraction (text/csv)', () => {
    it('extracts raw CSV string from utf-8 buffer', async () => {
      const csvContent = 'id,name,amount\n1,Alice,100\n2,Bob,200\n3,Charlie,300';
      const buffer = Buffer.from(csvContent, 'utf-8');
      const result = await parseAttachment(buffer, 'text/csv');
      expect(result).toBe(csvContent);
    });

    it('handles MIME type parameters (e.g. text/csv; header=present)', async () => {
      const csvContent = 'col1,col2\nval1,val2';
      const buffer = Buffer.from(csvContent, 'utf-8');
      const result = await parseAttachment(buffer, 'text/csv; header=present');
      expect(result).toBe(csvContent);
    });

    it('enforces 5,000 character limit on CSV attachments', async () => {
      const header = 'id,data\n';
      const rows = '1,abcdefghij\n'.repeat(600); // > 5000 chars
      const csvContent = header + rows;
      const buffer = Buffer.from(csvContent, 'utf-8');
      const result = await parseAttachment(buffer, 'text/csv');

      expect(result.length).toBe(5000 + TRUNCATION_SUFFIX.length);
      expect(result).toBe(csvContent.slice(0, 5000) + TRUNCATION_SUFFIX);
    });
  });

  describe('PDF extraction (application/pdf)', () => {
    it('extracts text from PDF buffer using pdf-parse', async () => {
      const pdfText = 'Invoice #INV-2026-001\nVendor: Rivera Consulting\nTotal: $1,250.00';
      mockPdfParse.mockResolvedValueOnce({ text: pdfText });

      const fakePdfBuffer = Buffer.from('%PDF-1.4 fake pdf data');
      const result = await parseAttachment(fakePdfBuffer, 'application/pdf');

      expect(mockPdfParse).toHaveBeenCalledTimes(1);
      expect(mockPdfParse).toHaveBeenCalledWith(fakePdfBuffer);
      expect(result).toBe(pdfText);
    });

    it('handles application/x-pdf MIME type', async () => {
      mockPdfParse.mockResolvedValueOnce({ text: 'Parsed from x-pdf' });
      const buffer = Buffer.from('%PDF-1.4 data');
      const result = await parseAttachment(buffer, 'application/x-pdf');
      expect(result).toBe('Parsed from x-pdf');
    });

    it('handles uppercase APPLICATION/PDF', async () => {
      mockPdfParse.mockResolvedValueOnce({ text: 'Uppercase MIME' });
      const buffer = Buffer.from('%PDF-1.4 data');
      const result = await parseAttachment(buffer, 'APPLICATION/PDF');
      expect(result).toBe('Uppercase MIME');
    });

    it('handles Uint8Array input buffer', async () => {
      mockPdfParse.mockResolvedValueOnce({ text: 'From Uint8Array' });
      const uint8 = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
      const result = await parseAttachment(uint8, 'application/pdf');
      expect(result).toBe('From Uint8Array');
      expect(mockPdfParse).toHaveBeenCalledWith(Buffer.from(uint8));
    });

    it('enforces 5,000 character limit on PDF extracted text', async () => {
      const longPdfText = 'Z'.repeat(8500);
      mockPdfParse.mockResolvedValueOnce({ text: longPdfText });

      const buffer = Buffer.from('%PDF-1.4 data');
      const result = await parseAttachment(buffer, 'application/pdf');

      expect(result.length).toBe(5000 + TRUNCATION_SUFFIX.length);
      expect(result).toBe('Z'.repeat(5000) + TRUNCATION_SUFFIX);
    });

    it('handles PDF with empty extracted text', async () => {
      mockPdfParse.mockResolvedValueOnce({ text: '' });
      const buffer = Buffer.from('%PDF-1.4 empty');
      const result = await parseAttachment(buffer, 'application/pdf');
      expect(result).toBe('');
    });

    it('propagates error when pdf-parse fails', async () => {
      mockPdfParse.mockRejectedValueOnce(new Error('Corrupted PDF structure'));
      const buffer = Buffer.from('invalid pdf stream');

      await expect(parseAttachment(buffer, 'application/pdf')).rejects.toThrow('Corrupted PDF structure');
    });
  });

  describe('Unsupported MIME types and invalid inputs', () => {
    it('throws explicit failure for image/png', async () => {
      const buffer = Buffer.from('fake image');
      await expect(parseAttachment(buffer, 'image/png')).rejects.toThrow('Unsupported MIME type: image/png');
    });

    it('throws explicit failure for application/zip', async () => {
      const buffer = Buffer.from('fake zip');
      await expect(parseAttachment(buffer, 'application/zip')).rejects.toThrow('Unsupported MIME type: application/zip');
    });

    it('throws explicit failure for application/json', async () => {
      const buffer = Buffer.from('{"key": "value"}');
      await expect(parseAttachment(buffer, 'application/json')).rejects.toThrow('Unsupported MIME type: application/json');
    });

    it('throws explicit failure for application/octet-stream', async () => {
      const buffer = Buffer.from([0x00, 0x01, 0x02]);
      await expect(parseAttachment(buffer, 'application/octet-stream')).rejects.toThrow('Unsupported MIME type: application/octet-stream');
    });

    it('throws error when buffer is missing or falsy', async () => {
      await expect(parseAttachment(null, 'text/plain')).rejects.toThrow('Attachment buffer is required');
      await expect(parseAttachment(undefined, 'text/plain')).rejects.toThrow('Attachment buffer is required');
    });

    it('throws error when mimeType is missing or not a string', async () => {
      const buffer = Buffer.from('content');
      await expect(parseAttachment(buffer, null)).rejects.toThrow('Unsupported MIME type: null');
      await expect(parseAttachment(buffer, undefined)).rejects.toThrow('Unsupported MIME type: undefined');
      await expect(parseAttachment(buffer, '')).rejects.toThrow('Unsupported MIME type: ');
    });
  });
});
