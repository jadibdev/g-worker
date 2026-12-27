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

export type TrialLimit = 'allowance' | 'checked';

/** Which trial limit stops the account's scans: the drafts it may have, or the emails the AI may check today. `null` while neither does. */
export function trialLimitReached(
  client: Pick<DashboardClient, 'allowanceEnforced' | 'emailAllowance' | 'emailsUsed' | 'triageLimit' | 'emailsTriaged' | 'triageDay'> | null | undefined,
): TrialLimit | null {
  if (emailsLeftOf(client) === 0) return 'allowance';
  if (!client?.allowanceEnforced || typeof client.triageLimit !== 'number') return null;
  const today = new Date().toISOString().slice(0, 10);
  return client.triageDay === today && (client.emailsTriaged ?? 0) >= client.triageLimit ? 'checked' : null;
}
