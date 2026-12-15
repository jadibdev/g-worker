import type { DashboardClient } from '../data/types';

/**
 * Emails the account may still have processed, or `null` where there is no
 * limit to show (self-hosted instances, and any client without the numbers).
 */
export function emailsLeftOf(
  client: Pick<DashboardClient, 'allowanceEnforced' | 'emailAllowance' | 'emailsUsed'> | null | undefined,
): number | null {
  if (!client?.allowanceEnforced || typeof client.emailAllowance !== 'number') return null;
  return Math.max(0, client.emailAllowance - (client.emailsUsed ?? 0));
}
