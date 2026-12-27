import type { DashboardActivity } from '../data/types';
import { findSentActivity } from './threadDraft';

export const FEED_TABS = ['needs_attention', 'drafts_ready', 'completed'] as const;
export type FeedTab = (typeof FEED_TABS)[number];

/** One card in the feed: an email thread, or an activity that belongs to none. */
export interface FeedCard {
  key: string;
  tab: FeedTab;
  threadId?: string;
  activities: DashboardActivity[];
}

function tabOf(activity: DashboardActivity): FeedTab {
  if (activity.type === 'context_needed' || activity.missingContext) return 'needs_attention';
  if (activity.isSent || findSentActivity([activity]) || activity.category === 'SUCCESS') return 'completed';
  if (activity.draftBody || activity.status === 'amber') return 'drafts_ready';
  return 'completed';
}

/** The cards in order, threads first. A thread sits where its most pressing activity belongs. */
export function feedCards(activities: DashboardActivity[]): FeedCard[] {
  const threads = new Map<string, DashboardActivity[]>();
  const single: FeedCard[] = [];
  for (const activity of activities) {
    if (activity.threadId) threads.set(activity.threadId, [...(threads.get(activity.threadId) ?? []), activity]);
    else single.push({ key: `activity:${activity.id}`, tab: tabOf(activity), activities: [activity] });
  }
  const grouped = [...threads].map(([threadId, list]): FeedCard => {
    const tabs = list.map(tabOf);
    return { key: `thread:${threadId}`, tab: FEED_TABS.find((tab) => tabs.includes(tab))!, threadId, activities: list };
  });
  return [...grouped, ...single];
}

export interface FeedTracking {
  /** Each card's tab at the last look; null until the feed has loaded once. */
  places: Record<string, FeedTab> | null;
  /** Tabs that gained a card the user has not looked at yet. */
  unseen: FeedTab[];
  /** The tab a card just moved to after the user answered or sent. */
  movedTo: FeedTab | null;
}

export const INITIAL_TRACKING: FeedTracking = { places: null, unseen: [], movedTo: null };

/** The tracking after the feed changed, or `prev` itself when no card moved, came or went. */
export function trackFeed(prev: FeedTracking, cards: FeedCard[], activeTab: FeedTab): FeedTracking {
  const places = Object.fromEntries(cards.map((card) => [card.key, card.tab]));
  if (!prev.places) return { ...INITIAL_TRACKING, places };
  const before = prev.places;
  const changed = cards.filter((card) => before[card.key] !== card.tab);
  if (changed.length === 0 && Object.keys(before).length === cards.length) return prev;

  const moved = changed.find((card) => before[card.key]);
  const unseen = FEED_TABS.filter(
    (tab) => tab !== activeTab && cards.some((c) => c.tab === tab) && (prev.unseen.includes(tab) || changed.some((c) => c.tab === tab)),
  );
  const movedTo = moved && moved.tab !== activeTab ? moved.tab : prev.movedTo;
  return { places, unseen, movedTo };
}

/** The tracking after the user opened a tab. */
export function openTab(prev: FeedTracking, tab: FeedTab): FeedTracking {
  return { ...prev, unseen: prev.unseen.filter((t) => t !== tab), movedTo: null };
}
