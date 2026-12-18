import type { DashboardClient } from '../data/types';

/** Approved and sent drafts after which the dashboard offers marking emails as read. */
export const MARK_READ_OFFER_AFTER_SENDS = 5;

/** Whether to ask now: hosted, still off, never answered, and the user has sent enough drafts. */
export function shouldOfferMarkRead(
  client: Pick<DashboardClient, 'allowanceEnforced' | 'markAsRead' | 'markReadOfferDismissed' | 'draftsSent'> | null | undefined,
): boolean {
  return Boolean(
    client?.allowanceEnforced &&
      !client.markAsRead &&
      !client.markReadOfferDismissed &&
      (client.draftsSent ?? 0) >= MARK_READ_OFFER_AFTER_SENDS,
  );
}
