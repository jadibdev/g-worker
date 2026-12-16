import { createHmac } from 'node:crypto';

/**
 * What Delete my data keeps instead of the address: an HMAC-SHA256 of the
 * normalized email under a server secret, so it can't be checked against a
 * list of addresses without that secret.
 */
export function usageFingerprint(key: string, email: string): string {
  return createHmac('sha256', key).update(email.trim().toLowerCase()).digest('hex');
}
