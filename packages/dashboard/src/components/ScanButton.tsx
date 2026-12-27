'use client';

import { useState } from 'react';
import { useDataSource } from '../data/DashboardDataProvider';
import { RATE_LIMIT_PAUSE_MS, runScanLoop, type ScanStop, type ScanTotals } from '../lib/scanLoop';
import type { TrialLimit } from '../lib/allowance';
import styles from '../styles/components/scan-button.module.css';

const STOP_TEXT: Record<ScanStop, string> = {
  done: '',
  allowance: 'Stopped: this account reached a limit.',
  busy: 'A scan is already running. Try again in a minute.',
  skipped: 'Nothing was scanned.',
  error: 'Something went wrong. Click Scan & draft to pick up where it left off.',
  'no-progress': 'Some emails could not be processed. Try again later.',
  'rate-limited': 'Gmail is still limiting how fast G-worker can read. Try again in a few minutes.',
  'call-limit': 'That was a lot of email. Click again to continue.',
};

/** Stops after which what was found is worth saying; after the others, only why it stopped. */
const FINDS_RESULTS = new Set<ScanStop>(['done', 'allowance', 'call-limit']);

const LIMIT_TEXT: Record<TrialLimit, string> = {
  allowance: 'Stopped: no emails left in your allowance.',
  checked: 'That is all the email G-worker can check today. Come back tomorrow for the rest.',
};

/** What to say after a scan: at a trial limit, the limit, even when the last email used the last slot. */
export function messageAfterScan(message: string, limit: TrialLimit | null, running: boolean): string {
  return limit && !running ? LIMIT_TEXT[limit] : message;
}

/** What the scan found, in a sentence or two. */
export function scanResult({ processed, drafted, questions }: Pick<ScanTotals, 'processed' | 'drafted' | 'questions'>): string {
  if (processed === 0) return 'No new email since your last scan.';
  const checked = `${processed} ${processed === 1 ? 'email' : 'emails'} checked.`;
  const found = [
    questions > 0 && `${questions} ${questions === 1 ? 'question' : 'questions'} (Needs Attention)`,
    drafted > 0 && `${drafted} ${drafted === 1 ? 'draft' : 'drafts'} (Drafts Ready)`,
  ].filter(Boolean);
  return found.length > 0 ? `${checked} Found ${found.join(' and ')}.` : `${checked} None needed a reply.`;
}

/** Runs Scan & draft until the inbox is done or the allowance is used up. Hidden where the data source has no mailbox (the demo). */
export default function ScanButton({
  limit = null,
  onboarding = false,
  onRunningChange,
}: {
  limit?: TrialLimit | null;
  onboarding?: boolean;
  onRunningChange?: (running: boolean) => void;
}) {
  const source = useDataSource();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ScanTotals | null>(null);
  const [message, setMessage] = useState('');
  const [stopped, setStopped] = useState<ScanStop | null>(null);
  const [paused, setPaused] = useState(false);

  const scanAndDraft = source.scanAndDraft?.bind(source);
  if (!scanAndDraft) return null;
  const shownMessage = messageAfterScan(message, limit, running);

  const pause = async () => {
    setPaused(true);
    await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_PAUSE_MS));
    setPaused(false);
  };

  const onClick = async () => {
    setRunning(true);
    onRunningChange?.(true);
    setMessage('');
    setStopped(null);
    setProgress({ processed: 0, drafted: 0, questions: 0, failed: 0, calls: 0 });
    try {
      const { totals, stoppedBecause, reason } = await runScanLoop(scanAndDraft, setProgress, undefined, pause);
      setProgress(totals);
      setStopped(stoppedBecause);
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
      <button className={styles.button} onClick={onClick} disabled={running || limit !== null}>
        {running && <span className={styles.spinner} aria-hidden="true" />}
        {running ? 'Scanning…' : 'Scan & draft'}
      </button>
      {limit && !progress && <p className={styles.note}>{LIMIT_TEXT[limit]}</p>}
      {onboarding && !running && !progress && !limit && <p className={styles.note}>Your first scan starts by learning about your business from recent email.</p>}
      {progress && (
        <p className={styles.note} role="status">
          {paused ? (
            'Gmail asked us to slow down. Continuing in about a minute. Keep this tab open.'
          ) : onboarding && running && progress.calls === 0 ? (
            'Getting to know your business. Keep this tab open until it finishes.'
          ) : running && progress.processed === 0 && progress.failed === 0 ? (
            'Reading your recent email…'
          ) : running ? (
            `${progress.processed} ${progress.processed === 1 ? 'email' : 'emails'} checked…`
          ) : (
            `${stopped && FINDS_RESULTS.has(stopped) && (progress.processed > 0 || !shownMessage) ? `${scanResult(progress)} ` : ''}${shownMessage}`.trim()
          )}
        </p>
      )}
    </div>
  );
}
