import { NextResponse } from 'next/server';
import { GoogleOAuthClient } from '@plaintextops/adk';

export async function GET() {
  const client = new GoogleOAuthClient();
  const url = client.getAuthUrl(client.SCOPES);
  return NextResponse.redirect(url);
}
