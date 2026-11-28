/**
 * Browser boundary (spec §6.1, old spec §5.3). The store returns the decrypted
 * OAuth refresh token to server callers; anything sent to the browser goes
 * through this first, so the token never leaves the server. The UI uses
 * `hasRefreshToken` to know whether Gmail is connected.
 */
export function sanitizeClientForBrowser<T extends Record<string, unknown>>(
  client: T | null | undefined,
): (Omit<T, 'refreshToken'> & { hasRefreshToken: boolean }) | null {
  if (!client) return null;
  const { refreshToken, ...safe } = client;
  return { ...safe, hasRefreshToken: Boolean(client.hasRefreshToken || refreshToken) };
}
