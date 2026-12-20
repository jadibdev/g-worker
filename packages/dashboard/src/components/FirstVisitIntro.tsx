import type { FirstVisitStage } from '../lib/firstVisit';
import styles from '../styles/components/first-visit.module.css';
import ScanProgressCard from './ScanProgressCard';

/** What the first-visit screen says above the Scan & draft button. */
export default function FirstVisitIntro({ stage, progress }: { stage: FirstVisitStage; progress: number }) {
  if (stage === 'learning') return <ScanProgressCard progress={progress} status="scanning" />;
  return (
    <div className={styles.intro}>
      <h1 className={styles.title}>{stage === 'start' ? 'Let’s catch up on your email.' : 'Going through your email.'}</h1>
      <p className={styles.text}>
        {stage === 'start'
          ? 'G-worker sorts your last two weeks of email and drafts the replies. Nothing is sent until you approve it.'
          : 'Drafts and questions appear here as they’re ready. Keep this tab open until it finishes.'}
      </p>
    </div>
  );
}
