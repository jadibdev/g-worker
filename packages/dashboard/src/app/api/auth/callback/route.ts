import { NextResponse, type NextRequest } from 'next/server';
import { GoogleOAuthClient } from '@g-worker/adk';
import { isEmailAllowed } from '@g-worker/adk/services';
import { signSession, SESSION_COOKIE, sessionCookieOptions } from '@/lib/session';
import { services } from '@/lib/services';
import { usageFingerprint } from '@/lib/usageFingerprint';
import { OAUTH_STATE_COOKIE, clearedOAuthStateCookieOptions, isValidOAuthState } from '@/lib/oauthState';
import { gmail as gmailClient } from '@googleapis/gmail';
import { isDemoMode } from '@/lib/demoMode';
import { demoModeRefusal } from '@/lib/demoModeRoute';

/** How long the callback waits for the worker to accept the onboarding scan (it answers 202 at once). */
const ONBOARDING_REQUEST_TIMEOUT_MS = 3000;

/**
 * Asks the worker to run the onboarding inbox scan (F4: the web tier never
 * runs long work itself). Never throws: a failure is logged, and the client is
 * left at scanStatus 'scanning', which the worker's sync loop restarts on its
 * next pass for this tenant.
 */
async function requestOnboardingScan(userId: string): Promise<void> {
  const { url, apiKey } = services.config.worker;
  if (!url || !apiKey) {
    console.warn('[Auth] WORKER_URL / WORKER_API_KEY not set; the worker sync loop will start the onboarding scan.');
    return;
  }
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/scan-onboarding`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ userId }),
      signal: AbortSignal.timeout(ONBOARDING_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`worker answered ${res.status}`);
  } catch (err: any) {
    console.error(`[Auth] Could not start the onboarding scan for ${userId}: ${err?.message || err}. The worker sync loop will retry it.`);
  }
}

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
  // Demo deployments have no Google OAuth client: refuse before reading anything.
  if (isDemoMode()) return demoModeRefusal('Google sign-in');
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

    // Only the accounts in ALLOWED_EMAILS may connect, unless OPEN_SIGNUP (hosted) admits any
    // Google account. Nothing is stored for anyone refused, and the grant they just gave is revoked.
    if (!email || (!config.openSignup && !isEmailAllowed(config.allowedEmails, email))) {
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

    // Hosted: an account that was deleted and signs up again gets its used counts
    // back. Safe on every sign-in: the record is consumed, and counters only rise.
    if (config.openSignup) {
      await store.restoreUsage(userId, usageFingerprint(config.usageFingerprintKey!, userId));
    }

    if (!hasContext && config.onboardOnDemand) {
      // No worker here: the first Scan & draft call runs the onboarding scan.
      await store.saveClient(userId, { scanStatus: 'pending', scanProgress: 0 });
    } else if (!hasContext) {
      console.log(`[Auth] New user ${userId} detected. Asking the worker for the onboarding scan...`);
      // Shown as in progress right away; also the state the worker resumes from if this request fails.
      await store.saveClient(userId, { scanStatus: 'scanning', scanProgress: 0 });
      await requestOnboardingScan(userId);
    } else {
      console.log(`[Auth] Existing user ${userId} re-authenticated. Skipping scan.`);
      // Clear any stuck scanning status just in case
      await store.saveClient(userId, { scanStatus: 'complete' });
    }

    // Gmail push is optional (spec §6.2): register a watch only when a topic is configured.
    // Only the expiration is saved. historyId belongs to the sync loop, and the watch's
    // current historyId must never move it past messages that have not been synced.
    const pubsubTopic = config.sync.pubsubTopic;
    if (pubsubTopic) {
      try {
        const gmail = gmailClient({ version: 'v1', auth: authClient.getClient() });
        const watchRes = await gmail.users.watch({
          userId: 'me',
          requestBody: { labelIds: ['INBOX'], topicName: pubsubTopic },
        });
        await store.saveClient(userId, { watchExpiration: watchRes.data.expiration });
        console.log(`[Auth] Registered the Gmail watch for ${userId}.`);
      } catch (err) {
        console.error(`[Auth] Failed to register watch for ${userId}:`, err);
      }
    }

    const response = redirectWithoutState('/');
    response.cookies.set(SESSION_COOKIE, signSession(userId), sessionCookieOptions());
    return response;
  } catch (error) {
    console.error("Auth Callback Error:", error);
    return redirectWithoutState('/?error=auth_failed');
  }
}
