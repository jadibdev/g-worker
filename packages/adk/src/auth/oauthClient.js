import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export class GoogleOAuthClient {
  constructor() {
    this.clientId = process.env.GOOGLE_CLIENT_ID;
    this.clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    // For local terminal testing, we use the "Out of Band" (oob) URI.
    // For a real web app, this would be your server's callback URL.
    this.redirectUri = process.env.GOOGLE_REDIRECT_URI || 'urn:ietf:wg:oauth:2.0:oob';
    
    if (!this.clientId || !this.clientSecret) {
      throw new Error('Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in .env');
    }

    this.SCOPES = [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/spreadsheets'
    ];

    this.oauth2Client = new google.auth.OAuth2(
      this.clientId,
      this.clientSecret,
      this.redirectUri
    );
  }

  /**
   * Generates the URL the user needs to click to authorize the app.
   * @param {string[]} scopes Array of Google API scopes
   * @returns {string} The authorization URL
   */
  getAuthUrl(scopes) {
    return this.oauth2Client.generateAuthUrl({
      access_type: 'offline', // Requests a refresh token
      prompt: 'consent', // Forces the consent screen so we always get a refresh token
      scope: scopes,
    });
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
   * @returns {Object} The configured OAuth2 client
   */
  getClient() {
    return this.oauth2Client;
  }
}
