import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import FeedTabs from '../src/components/FeedTabs';
import type { DashboardActivity } from '../src/data/types';
import { INITIAL_TRACKING, feedCards, loadSeen, openTab, saveSeen, tabBadge, trackFeed } from '../src/lib/feedTabs';

const at = '2026-12-26T10:00:00Z';
const question: DashboardActivity = { id: 'q', timestamp: at, threadId: 'T', type: 'context_needed', missingContext: 'Rates?' };
const draft: DashboardActivity = { id: 'd', timestamp: at, threadId: 'T', draftBody: 'Hi', category: 'INQUIRY' };
/** As `approveAndSendDraft` stores it: no `isSent`, and the draft text is still there. */
const sent: DashboardActivity = { ...draft, type: 'sent', status: 'sent', sentAt: at };

describe('feed tabs', () => {
  it('a question, its draft and the sent email each land in their own tab', () => {
    expect([question, draft, sent].map((a) => feedCards([a])[0].tab)).toEqual(['needs_attention', 'drafts_ready', 'completed']);
  });

  it('says where a card went after an answer and after a send, until the user opens a tab', () => {
    const loaded = trackFeed(INITIAL_TRACKING, feedCards([question]), 'needs_attention');
    expect(loaded).toMatchObject({ unseen: [], movedTo: null }); // nothing is news on load
    expect(trackFeed(loaded, feedCards([question]), 'needs_attention')).toBe(loaded);

    const answered = trackFeed(loaded, feedCards([draft]), 'needs_attention');
    expect(answered).toMatchObject({ unseen: ['thread:T'], movedTo: 'drafts_ready' });
    const html = renderToStaticMarkup(<FeedTabs cards={feedCards([draft])} active="needs_attention" tracking={answered} onOpen={() => {}} />);
    expect(html).toContain('Your draft is ready.');
    expect(html).toContain('View it in Drafts Ready');

    const opened = openTab(answered, 'drafts_ready');
    expect(opened).toMatchObject({ unseen: [], movedTo: null });
    expect(trackFeed(opened, feedCards([sent]), 'drafts_ready')).toMatchObject({ unseen: ['thread:T'], movedTo: 'completed' });
  });

  it('waiting tabs keep their count once opened; Completed counts only what is new', () => {
    const done = (n: number): DashboardActivity => ({ ...sent, id: `s${n}`, threadId: `S${n}` });
    const loaded = trackFeed(INITIAL_TRACKING, feedCards([done(1)]), 'needs_attention');
    const cards = feedCards([done(1), done(2), done(3), draft]);
    const later = trackFeed(loaded, cards, 'needs_attention');
    expect(tabBadge(cards, 'completed', later.unseen)).toEqual({ count: 2, isNew: true });
    expect(tabBadge(cards, 'drafts_ready', later.unseen)).toEqual({ count: 1, isNew: true });

    const seen = openTab(openTab(later, 'drafts_ready'), 'completed').unseen;
    expect(tabBadge(cards, 'completed', seen)).toEqual({ count: 0, isNew: false });
    expect(tabBadge(cards, 'drafts_ready', seen)).toEqual({ count: 1, isNew: false });
  });

  describe('across reloads', () => {
    afterEach(() => vi.unstubAllGlobals());
    const browser = () => {
      const items = new Map<string, string>();
      vi.stubGlobal('window', { localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v) } });
      return items;
    };

    it('keeps what is unseen, adds what arrived meanwhile, and forgets it once opened', () => {
      browser();
      const other: DashboardActivity = { ...sent, id: 'o', threadId: 'O' };
      saveSeen(trackFeed(loadSeen(feedCards([question]), 'needs_attention'), feedCards([draft]), 'needs_attention'));

      const reloaded = loadSeen(feedCards([draft, other]), 'needs_attention');
      expect(reloaded).toMatchObject({ unseen: ['thread:T', 'thread:O'], movedTo: null });

      saveSeen(openTab(reloaded, 'completed'));
      expect(loadSeen(feedCards([draft, other]), 'needs_attention').unseen).toEqual(['thread:T']);
    });

    it('shows no news on a first look, after another account, or with unreadable storage', () => {
      const items = browser();
      expect(loadSeen(feedCards([draft]), 'needs_attention').unseen).toEqual([]);
      saveSeen(trackFeed(INITIAL_TRACKING, feedCards([{ ...draft, threadId: 'someone-else' }]), 'needs_attention'));
      expect(loadSeen(feedCards([draft]), 'needs_attention').unseen).toEqual([]);
      for (const key of items.keys()) items.set(key, '{broken');
      expect(loadSeen(feedCards([draft]), 'needs_attention').unseen).toEqual([]);
    });
  });

  it('a new card highlights its tab without claiming anything moved', () => {
    const loaded = trackFeed(INITIAL_TRACKING, [], 'needs_attention');
    expect(trackFeed(loaded, feedCards([draft]), 'needs_attention')).toMatchObject({ unseen: ['thread:T'], movedTo: null });
  });
});
