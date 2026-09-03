import pdfParseModule from 'pdf-parse/lib/pdf-parse.js';

// Support both CommonJS export function and ESM default export wrapper
const pdfParse = typeof pdfParseModule === 'function'
  ? pdfParseModule
  : pdfParseModule?.default || pdfParseModule;

export const MAX_ATTACHMENT_TEXT_LENGTH = 5000;
export const TRUNCATION_SUFFIX = '...[TRUNCATED FOR LENGTH]';

/**
 * Truncates text to MAX_ATTACHMENT_TEXT_LENGTH characters and appends TRUNCATION_SUFFIX if exceeded.
 *
 * @param {string} text - Raw extracted text
 * @returns {string} Truncated or original text
 */
export function truncateText(text) {
  if (typeof text !== 'string') {
    return '';
  }
  if (text.length > MAX_ATTACHMENT_TEXT_LENGTH) {
    return text.slice(0, MAX_ATTACHMENT_TEXT_LENGTH) + TRUNCATION_SUFFIX;
  }
  return text;
}

/**
 * Parses an inbound email attachment buffer into clean text.
 *
 * Supported MIME types:
 * - 'application/pdf' (and 'application/x-pdf'): Extracted via pdf-parse/lib/pdf-parse.js
 * - 'text/plain': Extracted via buffer.toString('utf-8')
 * - 'text/csv': Extracted via buffer.toString('utf-8')
 *
 * Enforces a hard 5,000 character truncation limit on extracted text.
 *
 * @param {Buffer|Uint8Array|ArrayBuffer} buffer - Binary attachment data
 * @param {string} mimeType - MIME type of attachment
 * @returns {Promise<string>} Clean extracted text
 * @throws {Error} If buffer is missing or mimeType is unsupported
 */
export async function parseAttachment(buffer, mimeType) {
  if (!buffer) {
    throw new Error('Attachment buffer is required');
  }

  if (!mimeType || typeof mimeType !== 'string') {
    throw new Error(`Unsupported MIME type: ${mimeType}`);
  }

  const normalizedMime = mimeType.toLowerCase().split(';')[0].trim();
  const dataBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

  if (normalizedMime === 'application/pdf' || normalizedMime === 'application/x-pdf') {
    const parsed = await pdfParse(dataBuffer);
    const text = parsed && typeof parsed.text === 'string' ? parsed.text : '';
    return truncateText(text);
  }

  if (normalizedMime === 'text/plain' || normalizedMime === 'text/csv') {
    const text = dataBuffer.toString('utf-8');
    return truncateText(text);
  }

  throw new Error(`Unsupported MIME type: ${mimeType}`);
}

export default parseAttachment;
