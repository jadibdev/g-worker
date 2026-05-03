import { google } from 'googleapis';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export class GoogleDwdClient {
  /**
   * Initializes a Service Account client with Domain-Wide Delegation.
   * @param {string} subject The email address of the user to impersonate (e.g. 'ceo@plaintextops.com')
   * @param {string[]} scopes Array of Google API scopes
   */
  constructor(subject, scopes) {
    const clientEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
    // Replace literal '\n' strings in the env var with actual newlines
    const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');

    if (!clientEmail || !privateKey) {
      throw new Error('Missing GOOGLE_SERVICE_ACCOUNT_EMAIL or GOOGLE_PRIVATE_KEY in .env');
    }

    if (!subject) {
      throw new Error('A subject email is required for Domain-Wide Delegation.');
    }

    this.jwtClient = new google.auth.JWT({
      email: clientEmail,
      key: privateKey,
      scopes: scopes,
      subject: subject // This is what triggers Domain-Wide Delegation
    });
  }

  /**
   * Returns the authenticated client to be passed to Google APIs
   * @returns {Object} The configured JWT client
   */
  getClient() {
    return this.jwtClient;
  }
}
