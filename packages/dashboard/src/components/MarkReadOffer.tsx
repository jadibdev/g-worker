'use client';

import { useState } from 'react';

/** The one-time question; either answer ends it (the page stops showing it once the answer is saved). */
export default function MarkReadOffer({ onAnswer }: { onAnswer: (on: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const answer = async (on: boolean) => {
    setBusy(true);
    try {
      await onAnswer(on);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid="mark-read-offer">
      <p>Want me to mark emails as read once I&apos;ve handled them?</p>
      <button onClick={() => answer(true)} disabled={busy}>Yes, mark them as read</button>
      <button onClick={() => answer(false)} disabled={busy}>No, leave them unread</button>
    </div>
  );
}
