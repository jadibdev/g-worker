/**
 * Optional Gmail push mode (spec §6.2). Only active when `GMAIL_PUBSUB_TOPIC`
 * is set; otherwise the worker polls and never calls `users.watch`.
 */
import { OAuth2Client } from 'google-auth-library';

/** Gmail watches last 7 days; renew every 6 hours for those expiring within 48 hours. */
export const WATCH_RENEWAL_INTERVAL_MS = 6 * 60 * 60 * 1000;

export class WebhookAuthError extends Error {}

/**
 * Verifies the OIDC token Pub/Sub attaches to a push request (F3). Fails closed:
 * the token must be present, Google-signed, issued for `audience` (the fixed
 * `WEBHOOK_AUDIENCE`, never derived from the request), and belong to the push
 * subscription's service account (`PUBSUB_PUSH_SA_EMAIL`) with a verified email.
 *
 * @param {string | undefined} authorizationHeader
 * @param {{ audience?: string, serviceAccountEmail?: string, verifier?: Pick<OAuth2Client, 'verifyIdToken'> }} opts
 * @returns {Promise<object>} the token's claims
 * @throws {WebhookAuthError}
 */
export async function verifyPushToken(authorizationHeader, { audience, serviceAccountEmail, verifier = new OAuth2Client() }) {
  if (!audience || !serviceAccountEmail) {
    throw new WebhookAuthError('push mode is not configured (WEBHOOK_AUDIENCE / PUBSUB_PUSH_SA_EMAIL)');
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader || '');
  if (!match) throw new WebhookAuthError('missing bearer token');

  let claims;
  try {
    const ticket = await verifier.verifyIdToken({ idToken: match[1], audience });
    claims = ticket.getPayload();
  } catch (err) {
    throw new WebhookAuthError(`token rejected: ${err.message}`);
  }
  if (!claims) throw new WebhookAuthError('token has no payload');
  if (claims.aud !== audience) throw new WebhookAuthError('wrong audience');
  if (claims.email_verified !== true) throw new WebhookAuthError('email not verified');
  if ((claims.email || '').toLowerCase() !== serviceAccountEmail.toLowerCase()) {
    throw new WebhookAuthError('token is not from the push service account');
  }
  return claims;
}

/**
 * Renews Gmail watches that expire within 48 hours. Each tenant is isolated:
 * one failure doesn't stop the rest. Only the expiration is written. The stored
 * historyId belongs to the sync loop, and `users.watch` returning the mailbox's
 * *current* historyId must not move it forward past unsynced messages.
 */
export async function renewWatches({ store, gmailFor, topic, log = console }) {
  const clients = await store.getClientsForWatchRenewal();
  let renewed = 0;
  for (const client of clients) {
    try {
      const full = client.refreshToken ? client : await store.getClientFull(client.id);
      if (!full?.refreshToken) continue;
      const gmail = gmailFor(full);
      const res = await gmail.users.watch({ userId: 'me', requestBody: { labelIds: ['INBOX'], topicName: topic } });
      await store.saveClient(client.id, { watchExpiration: res.data.expiration });
      renewed++;
    } catch (err) {
      log.error(`[Watch] Renewal failed for ${client.id}: ${err.message}`);
    }
  }
  if (clients.length > 0) log.log(`[Watch] Renewed ${renewed}/${clients.length} watches.`);
  return { renewed, due: clients.length };
}
