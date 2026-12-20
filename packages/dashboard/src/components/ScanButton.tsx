'use client';

import { useState } from 'react';
import { useDataSource } from '../data/DashboardDataProvider';
import { RATE_LIMIT_PAUSE_MS, runScanLoop, type ScanStop, type ScanTotals } from '../lib/scanLoop';
import styles from '../styles/components/scan-button.module.css';

const STOP_TEXT: Record<ScanStop, string> = {
  done: 'Done. Your inbox is up to date.',
  allowance: 'Stopped: no emails left in your allowance.',
  busy: 'A scan is already running. Try again in a minute.',
  skipped: 'Nothing was scanned.',
  error: 'Something went wrong. Click Scan & draft to pick up where it left off.',
  'no-progress': 'Some emails could not be processed. Try again later.',
  'rate-limited': 'Gmail is still limiting how fast G-worker can read. Try again in a few minutes.',
  'call-limit': 'Scanned a lot of email. Click again to continue.',
};

/** What to say after a scan: at the limit, the limit, even when the last email used the last slot. */
export function messageAfterScan(message: string, limitReached: boolean, running: boolean): string {
  return limitReached && !running ? STOP_TEXT.allowance : message;
}

/** Runs Scan & draft until the inbox is done or the allowance is used up. Hidden where the data source has no mailbox (the demo). */
export default function ScanButton({
  limitReached = false,
  onboarding = false,
  onRunningChange,
}: {
  limitReached?: boolean;
  onboarding?: boolean;
  onRunningChange?: (running: boolean) => void;
}) {
  const source = useDataSource();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ScanTotals | null>(null);
  const [message, setMessage] = useState('');
  const [paused, setPaused] = useState(false);

  const scanAndDraft = source.scanAndDraft?.bind(source);
  if (!scanAndDraft) return null;
  const shownMessage = messageAfterScan(message, limitReached, running);

  const pause = async () => {
    setPaused(true);
    await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_PAUSE_MS));
    setPaused(false);
  };

  const onClick = async () => {
    setRunning(true);
    onRunningChange?.(true);
    setMessage('');
    setProgress({ processed: 0, failed: 0, calls: 0 });
    try {
      const { totals, stoppedBecause, reason } = await runScanLoop(scanAndDraft, setProgress, undefined, pause);
      setProgress(totals);
      setMessage(stoppedBecause === 'skipped' && reason ? `Nothing was scanned: ${reason}.` : STOP_TEXT[stoppedBecause]);
    } catch {
      setMessage(STOP_TEXT.error);
    } finally {
      setRunning(false);
      onRunningChange?.(false);
    }
  };

  return (
    <div className={styles.scan} data-testid="scan">
      <button className={styles.button} onClick={onClick} disabled={running || limitReached}>
        {running && <span className={styles.spinner} aria-hidden="true" />}
        {running ? 'Scanning…' : 'Scan & draft'}
      </button>
      {limitReached && !progress && <p className={styles.note}>{STOP_TEXT.allowance}</p>}
      {onboarding && !running && !message && !limitReached && <p className={styles.note}>Your first scan starts by learning about your business from recent email.</p>}
      {progress && (
        <p className={styles.note} role="status">
          {paused ? (
            'Gmail asked us to slow down. Continuing in about a minute. Keep this tab open.'
          ) : onboarding && running && progress.calls === 0 ? (
            'Getting to know your business. Keep this tab open until it finishes.'
          ) : running && progress.processed === 0 && progress.failed === 0 ? (
            'Reading your recent email…'
          ) : (
            <>
              {progress.processed} {progress.processed === 1 ? 'email' : 'emails'} scanned
              {shownMessage ? `. ${shownMessage}` : '…'}
            </>
          )}
        </p>
      )}
    </div>
  );
}
