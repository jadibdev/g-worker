import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import FeedTabs from '../src/components/FeedTabs';
import type { DashboardActivity } from '../src/data/types';
import { INITIAL_TRACKING, feedCards, openTab, trackFeed } from '../src/lib/feedTabs';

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
    expect(answered).toMatchObject({ unseen: ['drafts_ready'], movedTo: 'drafts_ready' });
    const html = renderToStaticMarkup(<FeedTabs cards={feedCards([draft])} active="needs_attention" tracking={answered} onOpen={() => {}} />);
    expect(html).toContain('Your draft is ready.');
    expect(html).toContain('View it in Drafts Ready');

    const opened = openTab(answered, 'drafts_ready');
    expect(opened).toMatchObject({ unseen: [], movedTo: null });
    expect(trackFeed(opened, feedCards([sent]), 'drafts_ready')).toMatchObject({ unseen: ['completed'], movedTo: 'completed' });
  });

  it('a new card highlights its tab without claiming anything moved', () => {
    const loaded = trackFeed(INITIAL_TRACKING, [], 'needs_attention');
    expect(trackFeed(loaded, feedCards([draft]), 'needs_attention')).toMatchObject({ unseen: ['drafts_ready'], movedTo: null });
  });
});
