import { OAuth2Client } from 'google-auth-library';

/**
 * The only Google scopes G-worker requests (spec §6.1): `gmail.modify` reads
 * messages and changes labels; `gmail.compose` creates drafts.
 * (`gmail.readonly` is a subset of `gmail.modify`, so it is not requested.)
 */
export const GMAIL_SCOPES = Object.freeze([
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.compose',
]);

export class GoogleOAuthClient {
  /**
   * @param {{ clientId?: string, clientSecret?: string, redirectUri?: string }} [options]
   *   Usually `services.config.google`. Missing values fall back to the
   *   environment (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and
   *   `${APP_URL}/api/auth/callback`) for callers that only refresh tokens.
   */
  constructor(options = {}) {
    this.clientId = options.clientId ?? process.env.GOOGLE_CLIENT_ID;
    this.clientSecret = options.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET;
    const appUrl = process.env.APP_URL?.trim().replace(/\/+$/, '');
    this.redirectUri = options.redirectUri ?? (appUrl ? `${appUrl}/api/auth/callback` : undefined);

    if (!this.clientId || !this.clientSecret) {
      throw new Error('Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in .env');
    }

    this.SCOPES = [...GMAIL_SCOPES];

    this.oauth2Client = new OAuth2Client({
      clientId: this.clientId,
      clientSecret: this.clientSecret,
      redirectUri: this.redirectUri,
    });
  }

  /**
   * Generates the URL the user needs to click to authorize the app.
   * @param {string[]} scopes Array of Google API scopes
   * @param {string} [state] The per-login CSRF nonce, echoed back to the callback
   * @returns {string} The authorization URL
   */
  getAuthUrl(scopes = this.SCOPES, state) {
    return this.oauth2Client.generateAuthUrl({
      access_type: 'offline', // Requests a refresh token
      prompt: 'consent', // Forces the consent screen so we always get a refresh token
      scope: scopes,
      ...(state ? { state } : {}),
    });
  }

  /**
   * Best-effort revocation of a token we decided not to keep.
   * @param {string | null | undefined} token A refresh or access token
   */
  async revokeToken(token) {
    if (!token) return;
    try {
      await this.oauth2Client.revokeToken(token);
    } catch (err) {
      console.warn('[OAuth] Token revocation failed:', err?.message || err);
    }
  }

  /**
   * Exchanges the code from the URL for a persistent refresh token.
   * @param {string} code The code pasted by the user
   * @returns {Promise<Object>} The tokens object containing access_token and refresh_token
   */
  async getTokensFromCode(code) {
    const { tokens } = await this.oauth2Client.getToken(code);
    this.oauth2Client.setCredentials(tokens);
    return tokens;
  }

  /**
   * Initializes the client from an existing refresh token (so the user doesn't have to log in again).
   * @param {string} refreshToken The saved refresh token
   */
  setRefreshToken(refreshToken) {
    this.oauth2Client.setCredentials({
      refresh_token: refreshToken
    });
  }

  /**
   * Returns the authenticated client to be passed to Google APIs (like gmail)
   * @returns {OAuth2Client} The configured OAuth2 client
   */
  getClient() {
    return this.oauth2Client;
  }
}
