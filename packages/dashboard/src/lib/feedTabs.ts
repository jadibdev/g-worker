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
  /** Keys of the cards that arrived in a tab the user has not opened since. */
  unseen: string[];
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
  const unseen = cards
    .filter((card) => card.tab !== activeTab && (changed.includes(card) || prev.unseen.includes(card.key)))
    .map((card) => card.key);
  const movedTo = moved && moved.tab !== activeTab ? moved.tab : prev.movedTo;
  return { places, unseen, movedTo };
}

/** The tracking after the user opened a tab. */
export function openTab(prev: FeedTracking, tab: FeedTab): FeedTracking {
  return { ...prev, unseen: prev.unseen.filter((key) => prev.places?.[key] !== tab), movedTo: null };
}

/** The number on a tab: what waits for the user, or in Completed only what they have not seen. */
export function tabBadge(cards: FeedCard[], tab: FeedTab, unseen: string[]): { count: number; isNew: boolean } {
  const inTab = cards.filter((card) => card.tab === tab);
  const fresh = inTab.filter((card) => unseen.includes(card.key)).length;
  return { count: tab === 'completed' ? fresh : inTab.length, isNew: fresh > 0 };
}

const SEEN_KEY = 'gworker:feed-seen';

/** This browser's localStorage, or null where there is none or it is blocked. */
function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Remembers which cards the user has seen: thread and activity ids only, nothing about the account. */
export function saveSeen({ places, unseen }: FeedTracking): void {
  if (!places) return;
  try {
    storage()?.setItem(SEEN_KEY, JSON.stringify({ places, unseen }));
  } catch {
    // Full or blocked storage: the highlights then last until the page reloads.
  }
}

/** The tracking when the page loads: what changed since the last visit is highlighted, with no message about a move. */
export function loadSeen(cards: FeedCard[], activeTab: FeedTab): FeedTracking {
  const firstLook = trackFeed(INITIAL_TRACKING, cards, activeTab);
  try {
    const saved = JSON.parse(storage()?.getItem(SEEN_KEY) ?? 'null') as Pick<FeedTracking, 'places' | 'unseen'> | null;
    if (!saved?.places || !Array.isArray(saved.unseen)) return firstLook;
    const known = Object.keys(saved.places);
    // Another account used this browser last: nothing here is news.
    if (known.length > 0 && !cards.some((card) => known.includes(card.key))) return firstLook;
    const tracked = trackFeed({ places: saved.places, unseen: saved.unseen, movedTo: null }, cards, activeTab);
    return openTab(tracked, activeTab);
  } catch {
    return firstLook;
  }
}
