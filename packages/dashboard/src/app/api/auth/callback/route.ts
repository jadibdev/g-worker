import { NextResponse } from 'next/server';
import { GoogleOAuthClient, ClientStore } from '@plaintextops/adk';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');

  if (!code) {
    return NextResponse.redirect(new URL('/onboarding', request.url));
  }

  try {
    const authClient = new GoogleOAuthClient();
    const tokens = await authClient.getTokensFromCode(code);
    
    // Use the new ClientStore
    const store = new ClientStore();
    
    // In V1, we just mock the userId as "default-user" for single-user dev testing
    // Later we would fetch the user's email from Google APIs using the token
    const userId = "default-user";
    
    await store.saveClient(userId, {
      refreshToken: tokens.refresh_token,
      agentActive: true,
      tone: 'Professional & Warm',
    });

    return NextResponse.redirect(new URL('/', request.url));
  } catch (error) {
    console.error("Auth Callback Error:", error);
    return NextResponse.redirect(new URL('/onboarding?error=auth_failed', request.url));
  }
}
