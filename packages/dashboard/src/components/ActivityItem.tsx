import { useState } from 'react';
import styles from '../styles/components/activity-item.module.css';
import { submitPositiveFeedback, submitCorrectionRule } from '../app/actions';

export type CategoryType = 'LEAD' | 'SUPPORT' | 'INQUIRY' | 'INTERNAL' | 'NEWSLETTER' | 'UNKNOWN';

interface ActivityItemProps {
  id: number;
  category: CategoryType;
  description: string;
  timestamp: string;
}

export default function ActivityItem({ id, category, description, timestamp }: ActivityItemProps) {
  const [isCorrecting, setIsCorrecting] = useState(false);
  const [correction, setCorrection] = useState('');
  const [status, setStatus] = useState<'idle' | 'saved'>('idle');

  const handlePositive = async () => {
    await submitPositiveFeedback(id);
    setStatus('saved');
    setTimeout(() => setStatus('idle'), 2000);
  };

  const handleSaveCorrection = async () => {
    if (!correction.trim()) return;
    await submitCorrectionRule(id, correction);
    setIsCorrecting(false);
    setCorrection('');
    setStatus('saved');
    setTimeout(() => setStatus('idle'), 2000);
  };

  return (
    <div className={styles.item}>
      <div className={styles.header}>
        <span className={`${styles.badge} ${styles[category.toLowerCase()]} `}>
          {category}
        </span>
        <div className={styles.actions}>
          {status === 'saved' ? (
            <span className={styles.savedBadge}>✓ Saved</span>
          ) : (
            <>
              <button className={styles.iconBtn} onClick={handlePositive} title="Good draft">👍</button>
              <button className={styles.iconBtn} onClick={() => setIsCorrecting(!isCorrecting)} title="Correct this">✏️</button>
            </>
          )}
        </div>
      </div>
      
      <span className={styles.description}>{description}</span>
      <span className={styles.timestamp}>{timestamp}</span>

      {isCorrecting && (
        <div className={styles.correctionBox}>
          <textarea
            className={styles.input}
            placeholder="What should the worker know for next time? (e.g. 'Always offer a 10% discount to commercial leads')"
            value={correction}
            onChange={(e) => setCorrection(e.target.value)}
            rows={2}
          />
          <div className={styles.correctionActions}>
            <button className={styles.btnCancel} onClick={() => setIsCorrecting(false)}>Cancel</button>
            <button className={styles.btnSave} onClick={handleSaveCorrection}>Save Rule</button>
          </div>
        </div>
      )}
    </div>
  );
}
