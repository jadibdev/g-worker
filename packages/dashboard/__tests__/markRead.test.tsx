import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MarkReadOffer from '../src/components/MarkReadOffer';
import { shouldOfferMarkRead } from '../src/lib/markRead';

const hosted = { allowanceEnforced: true, draftsSent: 5 };

describe('shouldOfferMarkRead', () => {
  it('asks after the fifth sent draft, in hosted mode only', () => {
    expect(shouldOfferMarkRead({ ...hosted, draftsSent: 4 })).toBe(false);
    expect(shouldOfferMarkRead(hosted)).toBe(true);
    expect(shouldOfferMarkRead({ ...hosted, allowanceEnforced: false })).toBe(false);
  });

  it('does not ask when the setting is on, or the offer was answered', () => {
    expect(shouldOfferMarkRead({ ...hosted, markAsRead: true })).toBe(false);
    expect(shouldOfferMarkRead({ ...hosted, markReadOfferDismissed: true })).toBe(false);
  });
});

describe('MarkReadOffer', () => {
  it('offers both answers', () => {
    const html = renderToStaticMarkup(<MarkReadOffer onAnswer={async () => {}} />);
    expect(html).toContain('Yes, mark them as read');
    expect(html).toContain('No, leave them unread');
  });
});
