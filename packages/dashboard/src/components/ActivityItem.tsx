import { useState } from 'react';
import styles from '../styles/components/activity-item.module.css';
import { useDataSource } from '../data/DashboardDataProvider';
import TracePanel from './TracePanel';

export type CategoryType = 'LEAD' | 'SUPPORT' | 'INQUIRY' | 'INTERNAL' | 'NEWSLETTER' | 'UNKNOWN' | 'SUCCESS' | 'SYSTEM';

interface ActivityItemProps {
  id: string | number;
  category: CategoryType;
  description: string;
  timestamp: string;
  body?: string;
  draftBody?: string;
  subject?: string;
  trace?: unknown;
}

export default function ActivityItem({ id, category, description, timestamp, body, draftBody, subject, trace }: ActivityItemProps) {
  const source = useDataSource();
  const [isCorrecting, setIsCorrecting] = useState(false);
  const [correction, setCorrection] = useState('');
  const [status, setStatus] = useState<'idle' | 'saved'>('idle');
  const [isApproved, setIsApproved] = useState(false);

  const handlePositive = async () => {
    await source.submitPositiveFeedback(id);
    setIsApproved(true);
  };

  const [isSavingRule, setIsSavingRule] = useState(false);

  const handleSaveCorrection = async () => {
    if (!correction.trim()) return;
    setIsSavingRule(true);
    try {
      await source.submitCorrection(id, correction);
      setIsCorrecting(false);
      setCorrection('');
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 2000);
    } finally {
      setIsSavingRule(false);
    }
  };

  return (
    <div className={styles.item}>
      <div className={styles.header}>
        <span className={`${styles.badge} ${styles[category.toLowerCase()]} `}>
          {category}
        </span>
        <div className={styles.actions}>
          {category.toUpperCase() === 'SUCCESS' || category.toUpperCase() === 'SYSTEM' ? (
            status === 'saved' ? (
              <span className={styles.savedBadge}>✓ Saved</span>
            ) : (
              <button className={`${styles.pillBtn} ${styles.teach}`} onClick={() => setIsCorrecting(!isCorrecting)} title="Teach G-worker">
                🎓 Teach G-worker
              </button>
            )
          ) : isApproved ? (
            <button className={`${styles.pillBtn} ${styles.approved}`} disabled>
              ✓ Approved
            </button>
          ) : status === 'saved' ? (
            <span className={styles.savedBadge}>✓ Saved</span>
          ) : (
            <>
              <button className={`${styles.pillBtn} ${styles.approve}`} onClick={() => setIsCorrecting(!isCorrecting)} title="Review Draft">
                📝 Review Draft
              </button>
              <button className={`${styles.pillBtn} ${styles.teach}`} onClick={async () => {
                await source.approveAndSendDraft(id);
                setStatus('saved');
                setTimeout(() => setStatus('idle'), 2000);
              }} title="Approve and Send">
                ✓ Approve & Send
              </button>
            </>
          )}
        </div>
      </div>
      
      <span className={styles.description}>{description}</span>
      <span className={styles.timestamp}>{timestamp}</span>

      <TracePanel trace={trace} />

      {isCorrecting && (
        <div className={styles.correctionBox}>
          {body && (
            <div style={{ marginBottom: '16px', padding: '12px', background: '#f8fafc', borderRadius: '4px', fontSize: '14px' }}>
              <strong>Original Email:</strong>
              <div style={{ marginTop: '8px', whiteSpace: 'pre-wrap', color: '#475569' }}>{body}</div>
            </div>
          )}
          {draftBody && (
            <div style={{ marginBottom: '16px', padding: '12px', background: '#e0f2fe', borderRadius: '4px', fontSize: '14px' }}>
              <strong>Proposed Draft:</strong>
              <div style={{ marginTop: '8px', whiteSpace: 'pre-wrap', color: '#0369a1' }}>{draftBody}</div>
            </div>
          )}
          <textarea
            className={styles.input}
            placeholder="Provide feedback on this draft. E.g. 'Always offer a 10% discount to commercial leads'"
            value={correction}
            onChange={(e) => setCorrection(e.target.value)}
            rows={2}
          />
          <div className={styles.correctionActions}>
            <button className={styles.btnCancel} onClick={() => setIsCorrecting(false)} disabled={isSavingRule}>Cancel</button>
            <button className={styles.btnSave} onClick={handleSaveCorrection} disabled={isSavingRule}>
              {isSavingRule ? (
                <>
                  <svg className={styles.spinner} viewBox="0 0 24 24">
                    <circle className={styles.spinnerCircle} cx="12" cy="12" r="10" fill="none" strokeWidth="3" />
                  </svg>
                  Saving...
                </>
              ) : (
                'Save Rule'
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
