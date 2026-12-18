'use client';

import { useState } from 'react';
import { useDataSource } from '../data/DashboardDataProvider';
import { runScanLoop, type ScanStop, type ScanTotals } from '../lib/scanLoop';

const STOP_TEXT: Record<ScanStop, string> = {
  done: 'Done. Your inbox is up to date.',
  allowance: 'Stopped: no emails left in your allowance.',
  busy: 'A scan is already running. Try again in a minute.',
  skipped: 'Nothing was scanned.',
  error: 'Something went wrong. Try again.',
  'no-progress': 'Some emails could not be processed. Try again later.',
  'call-limit': 'Scanned a lot of email. Click again to continue.',
};

/** What to say after a scan: at the limit, the limit, even when the last email used the last slot. */
export function messageAfterScan(message: string, limitReached: boolean, running: boolean): string {
  return limitReached && !running ? STOP_TEXT.allowance : message;
}

/** Runs Scan & draft until the inbox is done or the allowance is used up. Hidden where the data source has no mailbox (the demo). */
export default function ScanButton({ limitReached = false, onboarding = false }: { limitReached?: boolean; onboarding?: boolean }) {
  const source = useDataSource();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ScanTotals | null>(null);
  const [message, setMessage] = useState('');

  const scanAndDraft = source.scanAndDraft?.bind(source);
  if (!scanAndDraft) return null;
  const shownMessage = messageAfterScan(message, limitReached, running);

  const onClick = async () => {
    setRunning(true);
    setMessage('');
    setProgress({ processed: 0, failed: 0, calls: 0 });
    try {
      const { totals, stoppedBecause, reason } = await runScanLoop(scanAndDraft, setProgress);
      setProgress(totals);
      setMessage(stoppedBecause === 'skipped' && reason ? `Nothing was scanned: ${reason}.` : STOP_TEXT[stoppedBecause]);
    } catch {
      setMessage(STOP_TEXT.error);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div data-testid="scan">
      <button onClick={onClick} disabled={running || limitReached}>
        {running ? 'Scanning…' : 'Scan & draft'}
      </button>
      {limitReached && !progress && <p>{STOP_TEXT.allowance}</p>}
      {onboarding && !running && !message && !limitReached && <p>Your first scan starts by learning about your business from recent email.</p>}
      {progress && (
        <p role="status">
          {onboarding && running && progress.calls === 0 ? (
            'Getting to know your business from recent email…'
          ) : (
            <>
              {progress.processed} {progress.processed === 1 ? 'email' : 'emails'} scanned
              {progress.failed > 0 ? `, ${progress.failed} failed` : ''}
              {shownMessage ? `. ${shownMessage}` : '…'}
            </>
          )}
        </p>
      )}
    </div>
  );
}
