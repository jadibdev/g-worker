/**
 * Crash recovery for Gmail drafts (old spec §7.2, kept by OSS spec §6.2).
 *
 * `drafts.create` and the database writes that follow it are not atomic. If the
 * worker dies after Gmail has made the draft but before `processed_messages`
 * records it, the next attempt must adopt that draft instead of making a second
 * one. This checks Gmail itself, so it works even when the database never heard
 * about the draft.
 */

/**
 * Looks for a Gmail draft that an earlier attempt already created for this thread.
 *
 * 1. `knownDraftId` (from `processed_messages.gmail_draft_id`) or a pending draft
 *    for the thread: confirmed with `drafts.get`.
 * 2. Otherwise `drafts.list`, matched on `message.threadId`.
 *
 * `excludeDraftIds` are drafts already tracked for *other* messages in the same
 * thread (a pending reply to an earlier email). They are never adopted, so a
 * retry can't take over a draft that answers a different message.
 *
 * Resolves the draft resource (`{ id, message }`) or `null`. Gmail errors in
 * step 2 are logged and treated as "no draft found"; the caller then creates
 * one, which is the pre-reconciliation behavior.
 */
export async function findExistingDraftForThread(
  gmail,
  threadId,
  knownDraftId = null,
  pendingDrafts = [],
  { excludeDraftIds = [] } = {},
) {
  const excluded = new Set(excludeDraftIds);

  const candidateId =
    knownDraftId ||
    (pendingDrafts.find((d) => d.threadId === threadId && !excluded.has(d.draftId))?.draftId ?? null);

  if (candidateId) {
    const existing = await gmail.users.drafts.get({ userId: 'me', id: candidateId }).catch(() => null);
    if (existing?.data?.id) {
      return existing.data;
    }
  }

  try {
    let pageToken;
    do {
      const listRes = await gmail.users.drafts.list({ userId: 'me', includeSpamTrash: false, pageToken });
      const drafts = listRes?.data?.drafts || [];
      const match = drafts.find((d) => d.message?.threadId === threadId && !excluded.has(d.id));
      if (match?.id) {
        const fullDraft = await gmail.users.drafts.get({ userId: 'me', id: match.id }).catch(() => null);
        return fullDraft?.data || match;
      }
      pageToken = listRes?.data?.nextPageToken;
    } while (pageToken);
  } catch (err) {
    console.warn(`[DraftReconcile] Could not list drafts for thread ${threadId}:`, err.message);
  }

  return null;
}

/**
 * Whether `processEmail` should check Gmail before `drafts.create`.
 *
 * Only a retry can have left a draft behind: the lease was reclaimed
 * (`retryCount > 0`) or an earlier attempt recorded a draft id. On a first
 * attempt any draft in the thread belongs to another message, so adopting it
 * would attach this email's activity to a draft with different text.
 * (Deviation from old spec §7.3, which also checked on a pending draft for the
 * same thread; see docs/OSS_PROGRESS.md "P5 notes".)
 */
export function shouldReconcileDraft(lock) {
  return Boolean(lock?.existingDraftId) || (lock?.retryCount ?? 0) > 0;
}
