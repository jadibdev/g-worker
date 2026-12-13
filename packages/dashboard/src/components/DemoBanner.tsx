'use client';

import { useState } from 'react';
import styles from '../styles/components/demo-banner.module.css';

interface DemoBannerProps {
  /** "Recorded run · <model> · <date>" (or the placeholder warning). */
  runLabel: string;
  placeholder: boolean;
  onReset: () => Promise<void>;
}

/** Always on screen in the public demo, so no one mistakes it for a real inbox. */
export default function DemoBanner({ runLabel, placeholder, onReset }: DemoBannerProps) {
  const [resetting, setResetting] = useState(false);

  const reset = async () => {
    setResetting(true);
    try {
      await onReset();
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <div className={styles.spacer} aria-hidden="true" />
      <aside className={`${styles.banner} ${placeholder ? styles.placeholder : ''}`} aria-label="Demo notice">
        <strong className={styles.title}>Demo: sample inbox, no real email.</strong>
        <span className={styles.run}>{runLabel}</span>
        <button type="button" className={styles.reset} onClick={reset} disabled={resetting}>
          {resetting ? 'Resetting...' : 'Reset demo'}
        </button>
      </aside>
    </>
  );
}
