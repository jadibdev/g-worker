import { NextResponse } from 'next/server';
import { GoogleOAuthClient, ClientStore, InboxScanner, GeminiClient } from '@plaintextops/adk';
import { signSession } from '@/lib/session';
import { google } from 'googleapis';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');

  const protocol = request.headers.get('x-forwarded-proto') || 'https';
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const baseUrl = host ? `${protocol}://${host}` : request.url;

  if (!code) {
    return NextResponse.redirect(new URL('/', baseUrl));
  }

  try {
    const authClient = new GoogleOAuthClient();
    const tokens = await authClient.getTokensFromCode(code) as any;
    
    // Use the access token to get the user's Gmail address
    const profileRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    });
    const profile = await profileRes.json();
    const email = profile.emailAddress || 'Unknown';
    
    // Fallback name parsing
    const name = email.split('@')[0];
    
    // Use the new ClientStore
    const store = new ClientStore();
    
    // Use the email as the unique user ID (Firebase supports email strings as doc IDs)
    const userId = email.toLowerCase();
    
    // Check if the user is already onboarded (has business context)
    const existingClient = await store.getClient(userId) as any;
    const hasContext = !!existingClient?.businessContext;
    
    await store.saveClient(userId, {
      refreshToken: tokens.refresh_token || existingClient?.refreshToken,
      workerActive: true,
      email: email,
      name: name,
      // Only set default tone if not already set
      tone: existingClient?.tone || 'Professional & Warm',
      // Only set default categories if not already set
      categories: existingClient?.categories || {
        lead: true,
        support: true,
        inquiry: true,
        newsletter: false,
        internal: false,
        spam: false
      },
      ...(!existingClient ? { trialStartedAt: new Date().toISOString() } : {})
    });

    if (!hasContext) {
      console.log(`[Auth] New user ${userId} detected. Triggering background scan...`);
      const scanner = new InboxScanner(authClient, new GeminiClient(), store, userId);
      scanner.runFullScan().catch(err => console.error(`[Background Scan Error] for ${userId}:`, err));
    } else {
      console.log(`[Auth] Existing user ${userId} re-authenticated. Skipping scan.`);
      // Clear any stuck scanning status just in case
      await store.saveClient(userId, { scanStatus: 'complete' });
    }

    try {
      console.log(`[Auth] Initializing/Renewing Pub/Sub watch for ${userId}...`);
      const gmail = google.gmail({ version: 'v1', auth: authClient.getClient() as any });
      const watchRes = await gmail.users.watch({
        userId: 'me',
        requestBody: {
          labelIds: ['INBOX'],
          topicName: process.env.GMAIL_PUBSUB_TOPIC || 'projects/plaintextops/topics/gmail-notifications'
        }
      });
      console.log(`[Auth] Successfully registered watch for ${userId}. History ID: ${watchRes.data.historyId}`);
      await store.updateWatchStatus(userId, watchRes.data.historyId, watchRes.data.expiration);
    } catch (err) {
      console.error(`[Auth] Failed to register watch for ${userId}:`, err);
    }

    const response = NextResponse.redirect(new URL('/', baseUrl));
    const signedSession = signSession(userId);
    response.cookies.set('__session', signedSession, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 30 // 30 days
    });
    return response;
  } catch (error) {
    console.error("Auth Callback Error:", error);
    return NextResponse.redirect(new URL('/?error=auth_failed', baseUrl));
  }
}

