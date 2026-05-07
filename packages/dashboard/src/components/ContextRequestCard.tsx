import { useState } from 'react';
import styles from '../styles/components/context-request.module.css';
import { submitContextRule } from '../app/actions';

interface ContextRequestCardProps {
  activity: {
    id: number;
    category: string;
    description: string;
    missingContext: string;
    timestamp: string;
    subject: string;
  };
}

export default function ContextRequestCard({ activity }: ContextRequestCardProps) {
  const [answer, setAnswer] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!answer.trim()) return;
    setIsSubmitting(true);
    try {
      await submitContextRule(activity.id, answer);
    } catch (err) {
      console.error("Failed to submit context:", err);
      setIsSubmitting(false);
    }
  };

  const timeAgo = (dateStr: string) => {
    const seconds = Math.floor((new Date().getTime() - new Date(dateStr).getTime()) / 1000);
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ago`;
  };

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <div className={styles.tag}>
          <span>⚠️</span>
          <span>{activity.category}</span>
        </div>
        <span className={styles.timestamp}>{timeAgo(activity.timestamp)}</span>
      </div>

      <h4 className={styles.subject}>Context needed for "{activity.subject}"</h4>

      <div className={styles.missingInfo}>
        <span className={styles.missingInfoLabel}>Your worker needs to know:</span>
        <p className={styles.missingInfoText}>"{activity.missingContext}"</p>
      </div>

      <div className={styles.inputGroup}>
        <input 
          className={styles.input} 
          placeholder="Type the answer here..." 
          value={answer}
          onChange={e => setAnswer(e.target.value)}
          disabled={isSubmitting}
        />
        <button 
          className={styles.btnSubmit} 
          onClick={handleSubmit}
          disabled={isSubmitting || !answer.trim()}
        >
          {isSubmitting ? 'Submitting...' : 'Submit & Draft'}
        </button>
      </div>
    </div>
  );
}
