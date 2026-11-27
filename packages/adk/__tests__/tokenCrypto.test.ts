import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptToken, encryptToken, parseTokenKey, TokenCryptoError } from '../src/utils/tokenCrypto.ts';

const key = randomBytes(32).toString('hex');
const otherKey = randomBytes(32).toString('hex');
const token = '1//0gExampleRefreshToken-with_symbols.and/slashes';

/** Flips one hex digit in the given `:`-separated part. */
function tamper(payload: string, partIndex: number): string {
  const parts = payload.split(':');
  const part = parts[partIndex]!;
  parts[partIndex] = (part[0] === '0' ? '1' : '0') + part.slice(1);
  return parts.join(':');
}

describe('tokenCrypto', () => {
  it('round-trips a token', () => {
    const encrypted = encryptToken(token, key);
    expect(decryptToken(encrypted, key)).toBe(token);
  });

  it('uses the v1:<iv>:<tag>:<cipher> format with a fresh IV each time', () => {
    const a = encryptToken(token, key);
    const b = encryptToken(token, key);
    expect(a).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain(token);
  });

  it('accepts the key as a Buffer', () => {
    expect(decryptToken(encryptToken(token, parseTokenKey(key)), key)).toBe(token);
  });

  it('rejects a tampered auth tag', () => {
    const encrypted = encryptToken(token, key);
    expect(() => decryptToken(tamper(encrypted, 2), key)).toThrow(TokenCryptoError);
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encryptToken(token, key);
    expect(() => decryptToken(tamper(encrypted, 3), key)).toThrow(TokenCryptoError);
  });

  it('rejects the wrong key', () => {
    const encrypted = encryptToken(token, key);
    expect(() => decryptToken(encrypted, otherKey)).toThrow(/different TOKEN_ENCRYPTION_KEY/);
  });

  it('rejects malformed payloads without echoing them', () => {
    for (const bad of ['', token, 'v2:aa:bb:cc', 'v1:zz:zz:zz', 'v1:00:00:00']) {
      expect(() => decryptToken(bad, key)).toThrow(TokenCryptoError);
    }
    try {
      decryptToken(token, key);
    } catch (err) {
      expect((err as Error).message).not.toContain(token);
    }
  });

  it('rejects keys that are not 32 bytes of hex', () => {
    expect(() => encryptToken(token, 'abc')).toThrow(TokenCryptoError);
    expect(() => encryptToken(token, Buffer.alloc(16))).toThrow(TokenCryptoError);
  });
});
