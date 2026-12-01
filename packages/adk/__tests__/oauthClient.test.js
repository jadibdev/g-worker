import { describe, it, expect } from 'vitest';
import { GoogleOAuthClient, GMAIL_SCOPES } from '../src/auth/oauthClient.js';

const google = { clientId: 'id', clientSecret: 'secret', redirectUri: 'http://localhost:3000/api/auth/callback' };

describe('GoogleOAuthClient', () => {
  it('requests only gmail.modify and gmail.compose', () => {
    expect([...GMAIL_SCOPES]).toEqual([
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.compose',
    ]);
    expect(new GoogleOAuthClient(google).SCOPES).toEqual([...GMAIL_SCOPES]);
  });

  it('puts the state nonce, scopes and redirect URI into the auth URL', () => {
    const client = new GoogleOAuthClient(google);
    const url = new URL(client.getAuthUrl(client.SCOPES, 'nonce-123'));

    expect(url.searchParams.get('state')).toBe('nonce-123');
    expect(url.searchParams.get('redirect_uri')).toBe(google.redirectUri);
    expect(url.searchParams.get('access_type')).toBe('offline');
    const scopes = url.searchParams.get('scope').split(' ');
    expect(scopes).toEqual([...GMAIL_SCOPES]);
    expect(scopes.some((s) => s.includes('readonly'))).toBe(false);
  });

  it('omits state when none is given', () => {
    const url = new URL(new GoogleOAuthClient(google).getAuthUrl());
    expect(url.searchParams.has('state')).toBe(false);
  });
});
