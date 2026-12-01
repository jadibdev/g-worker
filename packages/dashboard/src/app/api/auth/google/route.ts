import { NextResponse } from 'next/server';
import { GoogleOAuthClient } from '@plaintextops/adk';
import { services } from '@/lib/services';
import { createOAuthState, OAUTH_STATE_COOKIE, oauthStateCookieOptions } from '@/lib/oauthState';

export async function GET() {
  const client = new GoogleOAuthClient(services.config.google);
  const state = createOAuthState();

  const response = NextResponse.redirect(client.getAuthUrl(client.SCOPES, state));
  response.cookies.set(OAUTH_STATE_COOKIE, state, oauthStateCookieOptions());
  return response;
}
