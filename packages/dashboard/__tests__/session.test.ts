import crypto from 'crypto';
import { describe, it, expect, vi } from 'vitest';

const SECRET = 'k'.repeat(40);

vi.mock('@/lib/services', () => ({ services: { config: { sessionSecret: 'k'.repeat(40) } } }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));

import { signSession, verifySession, SESSION_MAX_AGE_SECONDS } from '../src/lib/session';

const NOW = 1_800_000_000;

describe('session cookie', () => {
  it('round-trips a fresh cookie as userId|iat|exp|sig', () => {
    const value = signSession('owner@example.com', { now: NOW });
    const [userId, iat, exp, sig] = value.split('|');

    expect(userId).toBe('owner@example.com');
    expect(Number(iat)).toBe(NOW);
    expect(Number(exp)).toBe(NOW + SESSION_MAX_AGE_SECONDS);
    expect(sig).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(verifySession(value, { now: NOW + 60 })).toBe('owner@example.com');
  });

  it('uses SESSION_SECRET from the config by default', () => {
    const value = signSession('owner@example.com');

    expect(verifySession(value)).toBe('owner@example.com');
    expect(verifySession(value, { secret: 'x'.repeat(40) })).toBeNull();
  });

  it('rejects an expired cookie', () => {
    const value = signSession('owner@example.com', { now: NOW });

    expect(verifySession(value, { now: NOW + SESSION_MAX_AGE_SECONDS - 1 })).toBe('owner@example.com');
    expect(verifySession(value, { now: NOW + SESSION_MAX_AGE_SECONDS })).toBeNull();
    expect(verifySession(value, { now: NOW + SESSION_MAX_AGE_SECONDS * 10 })).toBeNull();
  });

  it('rejects a legacy userId|sig cookie, even with a valid legacy signature', () => {
    const legacySig = crypto.createHmac('sha256', SECRET).update('owner@example.com').digest('base64url');

    expect(verifySession(`owner@example.com|${legacySig}`, { now: NOW })).toBeNull();
  });

  it('rejects a tampered user id, timestamps or signature', () => {
    const value = signSession('owner@example.com', { now: NOW });
    const [userId, iat, exp, sig] = value.split('|');

    expect(verifySession(`attacker@example.com|${iat}|${exp}|${sig}`, { now: NOW })).toBeNull();
    expect(verifySession(`${userId}|${iat}|${Number(exp) + 3600}|${sig}`, { now: NOW })).toBeNull();
    expect(verifySession(`${userId}|${Number(iat) + 1}|${exp}|${sig}`, { now: NOW })).toBeNull();
    const flipped = sig.endsWith('A') ? `${sig.slice(0, -1)}B` : `${sig.slice(0, -1)}A`;
    expect(verifySession(`${userId}|${iat}|${exp}|${flipped}`, { now: NOW })).toBeNull();
    expect(verifySession(`${userId}|${iat}|${exp}|`, { now: NOW })).toBeNull();
  });

  it('rejects a validly signed cookie that lives longer than the max age or starts in the future', () => {
    const tooLong = signSession('owner@example.com', { now: NOW, maxAgeSeconds: SESSION_MAX_AGE_SECONDS + 1 });
    expect(verifySession(tooLong, { now: NOW })).toBeNull();

    const future = signSession('owner@example.com', { now: NOW + 3600 });
    expect(verifySession(future, { now: NOW })).toBeNull();
  });

  it('rejects malformed values', () => {
    for (const value of ['', 'a', 'a|b', 'a|b|c', 'a|1|2|s|extra', 'a|x|2|s', '|1|2|s']) {
      expect(verifySession(value, { now: NOW })).toBeNull();
    }
  });

  it('refuses to sign or verify without a 32+ character secret', () => {
    expect(() => signSession('u', { secret: 'short' })).toThrow(/SESSION_SECRET/);
    expect(() => verifySession('u|1|2|s', { secret: 'short' })).toThrow(/SESSION_SECRET/);
  });
});
