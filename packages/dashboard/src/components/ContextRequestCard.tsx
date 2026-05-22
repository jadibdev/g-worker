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
  cabinetItems?: any[];
}

export default function ContextRequestCard({ activity, cabinetItems = [] }: ContextRequestCardProps) {
  const [answer, setAnswer] = useState('');
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [showCabinetList, setShowCabinetList] = useState(false);

  const handleSubmit = async () => {
    if (!answer.trim() && selectedFileIds.length === 0) return;
    setIsSubmitting(true);
    try {
      await submitContextRule(activity.id, answer, selectedFileIds);
    } catch (err) {
      console.error("Failed to submit context:", err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDirectUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);
    formData.append('description', `Direct upload for context: ${activity.subject}`);
    
    const { uploadToCabinet } = await import('../app/cabinetActions');
    const res = await uploadToCabinet(formData);
    setIsUploading(false);

    if (res.success && res.item) {
      const newItemId = res.item.id;
      setSelectedFileIds(prev => {
        if (prev.includes(newItemId)) return prev;
        return [...prev, newItemId];
      });
    }
  };

  const toggleFile = (id: string) => {
    setSelectedFileIds(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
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
        <p className={styles.missingInfoText}>
          "{!activity.missingContext || activity.missingContext === 'null'
            ? 'I am missing some files or context needed to write a complete draft. Could you provide the details or upload the necessary documents below?'
            : activity.missingContext}"
        </p>
      </div>

      {selectedFileIds.length > 0 && (
        <div className={styles.attachmentStrip}>
          {selectedFileIds.map(fId => {
            const item = cabinetItems.find(i => i.id === fId);
            return item ? (
              <div key={fId} className={styles.attachmentPill}>
                <span>📄 {item.name}</span>
                <button onClick={() => toggleFile(fId)}>✕</button>
              </div>
            ) : null;
          })}
        </div>
      )}

      <div className={styles.inputGroup}>
        <input 
          className={styles.input} 
          placeholder="Type the answer here..." 
          value={answer}
          onChange={e => setAnswer(e.target.value)}
          disabled={isSubmitting}
        />
        
        <div className={styles.actions}>
          <div className={styles.secondaryActions}>
            <button 
              className={styles.btnSecondary}
              onClick={() => setShowCabinetList(!showCabinetList)}
            >
              📂 Cabinet
            </button>
            <label className={`${styles.btnSecondary} ${isUploading ? styles.disabled : ''}`}>
              {isUploading ? '...' : '📎 Upload'}
              <input type="file" onChange={handleDirectUpload} style={{ display: 'none' }} disabled={isUploading} />
            </label>
          </div>

          <button 
            className={styles.btnSubmit} 
            onClick={handleSubmit}
            disabled={isSubmitting || (!answer.trim() && selectedFileIds.length === 0)}
          >
            {isSubmitting ? 'Submitting...' : 'Submit & Draft'}
          </button>
        </div>
      </div>

      {showCabinetList && (
        <div className={styles.cabinetSelector}>
          <p className={styles.selectorTitle}>Select from Cabinet</p>
          <div className={styles.selectorList}>
            {cabinetItems.length > 0 ? (
              cabinetItems.map(item => (
                <div 
                  key={item.id} 
                  className={`${styles.selectorItem} ${selectedFileIds.includes(item.id) ? styles.selected : ''}`}
                  onClick={() => toggleFile(item.id)}
                >
                  <span>{item.name}</span>
                  {selectedFileIds.includes(item.id) && <span>✓</span>}
                </div>
              ))
            ) : (
              <p className={styles.emptySelector}>No documents in Cabinet.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
