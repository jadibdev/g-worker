import crypto from 'crypto';

import { cookies } from 'next/headers';
import { services } from '@/lib/services';

/**
 * Signed session cookie (spec §6.1).
 *
 * Value: `userId|iat|exp|sig`, where `iat`/`exp` are Unix seconds and `sig` is
 * HMAC-SHA256 (base64url) over `v2|userId|iat|exp` keyed by SESSION_SECRET.
 * The `v2|` prefix means a pre-expiry `userId|sig` cookie can never verify,
 * even if its parts happened to line up.
 */
export const SESSION_COOKIE = '__session';

/** How long a login lasts. Also used as the cookie's Max-Age. */
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days

/** Tolerated clock skew for an `iat` slightly in the future. */
const CLOCK_SKEW_SECONDS = 60;

const nowSeconds = () => Math.floor(Date.now() / 1000);

function sign(secret: string, userId: string, iat: number, exp: number): string {
  return crypto.createHmac('sha256', secret).update(`v2|${userId}|${iat}|${exp}`).digest('base64url');
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

function requireSecret(secret: string | undefined): string {
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must be set (32+ characters)');
  return secret;
}

export function signSession(
  userId: string,
  options: { secret?: string; now?: number; maxAgeSeconds?: number } = {},
): string {
  const secret = requireSecret(options.secret ?? services.config.sessionSecret);
  if (!userId || userId.includes('|')) throw new Error('Invalid session user id');
  const iat = options.now ?? nowSeconds();
  const exp = iat + (options.maxAgeSeconds ?? SESSION_MAX_AGE_SECONDS);
  return `${userId}|${iat}|${exp}|${sign(secret, userId, iat, exp)}`;
}

/** Returns the user id, or `null` for a missing, malformed, legacy, forged or expired cookie. */
export function verifySession(
  cookieValue: string | undefined | null,
  options: { secret?: string; now?: number } = {},
): string | null {
  if (!cookieValue) return null;
  const secret = requireSecret(options.secret ?? services.config.sessionSecret);

  const parts = cookieValue.split('|');
  if (parts.length !== 4) return null; // legacy `userId|sig` and anything else malformed
  const [userId, iatRaw, expRaw, signature] = parts;
  if (!userId || !/^\d{1,12}$/.test(iatRaw) || !/^\d{1,12}$/.test(expRaw) || !signature) return null;

  const iat = Number(iatRaw);
  const exp = Number(expRaw);
  if (!timingSafeEqualStrings(signature, sign(secret, userId, iat, exp))) return null;

  const now = options.now ?? nowSeconds();
  if (exp <= now) return null; // expired
  if (iat > now + CLOCK_SKEW_SECONDS) return null; // issued in the future
  if (exp - iat > SESSION_MAX_AGE_SECONDS) return null; // longer-lived than we ever issue
  return userId;
}

/** Cookie attributes for the session cookie. */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export async function getUserId(): Promise<string | null> {
  const cookieStore = await cookies();
  return verifySession(cookieStore.get(SESSION_COOKIE)?.value);
}
