import { NextResponse, type NextRequest } from 'next/server';
import { GoogleOAuthClient, InboxScanner } from '@plaintextops/adk';
import { isEmailAllowed } from '@plaintextops/adk/services';
import { signSession, SESSION_COOKIE, sessionCookieOptions } from '@/lib/session';
import { services } from '@/lib/services';
import { OAUTH_STATE_COOKIE, clearedOAuthStateCookieOptions, isValidOAuthState } from '@/lib/oauthState';
import { google } from 'googleapis';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** A small standalone page for a refused login. */
function errorPage(status: number, title: string, message: string): NextResponse {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · G-worker</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#0f172a;line-height:1.5}
h1{font-size:1.25rem}a{color:#2563eb}</style></head>
<body><h1>${escapeHtml(title)}</h1><p>${message}</p><p><a href="/">Back to G-worker</a></p></body></html>`;
  const response = new NextResponse(html, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  response.cookies.set(OAUTH_STATE_COOKIE, '', clearedOAuthStateCookieOptions());
  return response;
}

export async function GET(request: NextRequest) {
  const { config, store } = services;
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const baseUrl = config.appUrl;

  // F2: the state must match the nonce /api/auth/google stored for this browser.
  // Checked before the code is exchanged; the cookie is cleared on every outcome (single use).
  const expectedState = request.cookies.get(OAUTH_STATE_COOKIE)?.value;
  if (!isValidOAuthState(url.searchParams.get('state'), expectedState)) {
    return errorPage(
      400,
      'Sign-in link expired',
      'This sign-in attempt could not be verified. It may have expired or been used already. Please start again from the G-worker home page.',
    );
  }

  const redirectWithoutState = (path: string) => {
    const response = NextResponse.redirect(new URL(path, baseUrl));
    response.cookies.set(OAUTH_STATE_COOKIE, '', clearedOAuthStateCookieOptions());
    return response;
  };

  if (!code) {
    return redirectWithoutState('/');
  }

  try {
    const authClient = new GoogleOAuthClient(config.google);
    const tokens = await authClient.getTokensFromCode(code) as any;

    // Use the access token to get the user's Gmail address
    const profileRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    });
    const profile = await profileRes.json();
    const email: string | undefined = profile?.emailAddress;

    // Only the accounts in ALLOWED_EMAILS may connect. Nothing is stored for anyone else,
    // and the grant they just gave is revoked.
    if (!email || !isEmailAllowed(config.allowedEmails, email)) {
      console.warn(`[Auth] Refused sign-in for ${email ? 'an account not in ALLOWED_EMAILS' : 'an account with no Gmail address'}.`);
      await authClient.revokeToken(tokens.refresh_token || tokens.access_token);
      return errorPage(
        403,
        'This account is not allowed',
        `${email ? `<strong>${escapeHtml(email)}</strong> is` : 'This Google account is'} not on this G-worker instance's list of allowed accounts. ` +
          'If you run this instance, add the address to <code>ALLOWED_EMAILS</code> and restart it.',
      );
    }

    // Fallback name parsing
    const name = email.split('@')[0];

    // The lowercased email is the user id.
    const userId = email.toLowerCase();

    // Check if the user is already onboarded (has business context)
    const existingClient = await store.getClient(userId) as any;
    const hasContext = !!existingClient?.businessContext;

    await store.saveClient(userId, {
      refreshToken: tokens.refresh_token || existingClient?.refreshToken,
      workerActive: true,
      email: email,
      name: name,
      // Admission is ALLOWED_EMAILS now. The worker still syncs only 'approved' / 'hired'
      // clients until its status gate is removed (after P5), so mark allowed accounts approved.
      status: existingClient?.status === 'hired' ? 'hired' : 'approved',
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
    });

    if (!hasContext) {
      console.log(`[Auth] New user ${userId} detected. Triggering background scan...`);
      const scanner = new InboxScanner(authClient, services.ai, store, userId);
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

    const response = redirectWithoutState('/');
    response.cookies.set(SESSION_COOKIE, signSession(userId), sessionCookieOptions());
    return response;
  } catch (error) {
    console.error("Auth Callback Error:", error);
    return redirectWithoutState('/?error=auth_failed');
  }
}
