import type { ActivityId, DashboardActivity } from '../data/types';

/** Text the user typed over a draft, tied to the activity it was typed for. */
export interface DraftEdit {
  activityId: ActivityId;
  text: string;
}

export function findSentActivity(activities: DashboardActivity[]): DashboardActivity | undefined {
  return activities.find(a => a.type === 'sent' || a.status === 'sent' || a.description?.includes('Draft sent'));
}

/**
 * The draft a thread card shows and sends, with its text. Without an edit it
 * follows the data. With one, both the text and the activity stay put, so new
 * data can neither replace what the user typed nor turn it into the reply to
 * another message. An edit whose activity is gone is ignored.
 */
export function resolveThreadDraft(
  activities: DashboardActivity[],
  edit: DraftEdit | undefined,
): { draftActivity: DashboardActivity | undefined; draftText: string } {
  const edited = edit && activities.find(a => a.id === edit.activityId);
  if (edit && edited) return { draftActivity: edited, draftText: edit.text };
  const draftActivity = activities.find(a => a.draftBody && a.type !== 'context_needed') || findSentActivity(activities);
  return { draftActivity, draftText: draftActivity?.draftBody || '' };
}
