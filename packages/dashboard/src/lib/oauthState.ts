import crypto from 'crypto';

/**
 * OAuth `state` nonce against login CSRF (finding F2).
 *
 * `/api/auth/google` generates a fresh nonce per login, stores it in a
 * short-lived httpOnly cookie scoped to the callback path, and sends it to
 * Google as `state`. `/api/auth/callback` accepts the login only when the
 * returned `state` matches the cookie, and always clears the cookie, so each
 * nonce works once.
 */
export const OAUTH_STATE_COOKIE = '__oauth_state';

/** Time allowed to finish the Google consent screen. */
export const OAUTH_STATE_MAX_AGE_SECONDS = 10 * 60;

const STATE_COOKIE_PATH = '/api/auth/callback';

export function createOAuthState(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function oauthStateCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    // `lax` so the cookie is sent on Google's top-level GET redirect back to us.
    sameSite: 'lax' as const,
    path: STATE_COOKIE_PATH,
    maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
  };
}

/** Attributes that delete the state cookie (same name and path, expired). */
export function clearedOAuthStateCookieOptions() {
  return { ...oauthStateCookieOptions(), maxAge: 0 };
}

/** Timing-safe check that the `state` Google returned is the one we issued. */
export function isValidOAuthState(returned: string | null | undefined, expected: string | null | undefined): boolean {
  if (!returned || !expected) return false;
  const a = Buffer.from(returned, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
