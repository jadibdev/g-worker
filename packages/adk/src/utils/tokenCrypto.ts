/**
 * Encryption at rest for OAuth refresh tokens (spec §6.1, old spec §5.2).
 *
 * AES-256-GCM with a fresh 12-byte IV per value and a 16-byte auth tag:
 *   v1:<ivHex>:<tagHex>:<cipherHex>
 * `v1` names the format. There is a single key for now; a key-version field
 * can be added as `v2:<keyVersion>:...` later without breaking v1 values.
 *
 * The key is always passed in (from `config.tokenEncryptionKey`), never read
 * from the environment here.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const PREFIX = 'v1';

export class TokenCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenCryptoError';
  }
}

/** Parses a 64-hex-character (32-byte) key. */
export function parseTokenKey(keyHex: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
    throw new TokenCryptoError('Token encryption key must be 32 bytes as 64 hex characters');
  }
  return Buffer.from(keyHex, 'hex');
}

function toKey(key: string | Buffer): Buffer {
  if (typeof key === 'string') return parseTokenKey(key);
  if (key.length !== 32) throw new TokenCryptoError('Token encryption key must be 32 bytes');
  return key;
}

export function encryptToken(plaintext: string, key: string | Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, toKey(key), iv, { authTagLength: TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('hex'), tag.toString('hex'), ciphertext.toString('hex')].join(':');
}

/**
 * @throws {TokenCryptoError} when the value is malformed, was tampered with, or
 *   was encrypted with a different key. The message never includes the value.
 */
export function decryptToken(payload: string, key: string | Buffer): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new TokenCryptoError('Encrypted token has an unknown format');
  }
  const [, ivHex, tagHex, cipherHex] = parts as [string, string, string, string];
  const hex = /^(?:[0-9a-f]{2})*$/i;
  if (!hex.test(ivHex) || !hex.test(tagHex) || !hex.test(cipherHex)) {
    throw new TokenCryptoError('Encrypted token has an unknown format');
  }
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw new TokenCryptoError('Encrypted token has an unknown format');
  }

  try {
    const decipher = createDecipheriv(ALGORITHM, toKey(key), iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    throw new TokenCryptoError(
      'Could not decrypt token: it was altered or encrypted with a different TOKEN_ENCRYPTION_KEY',
    );
  }
}
