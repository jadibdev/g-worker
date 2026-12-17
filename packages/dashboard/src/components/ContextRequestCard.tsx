import { useState, useRef } from 'react';
import styles from '../styles/components/context-request.module.css';
import { useDataSource } from '../data/DashboardDataProvider';
import type { CabinetItem, DashboardActivity } from '../data/types';
import TracePanel from './TracePanel';
import { isDemoMode } from '../lib/demoMode';

interface ContextRequestCardProps {
  activity: DashboardActivity;
  cabinetItems: CabinetItem[];
  isInline?: boolean;
}

export default function ContextRequestCard({ activity, cabinetItems, isInline = false }: ContextRequestCardProps) {
  const source = useDataSource();
  const [answer, setAnswer] = useState('');
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [showCabinetList, setShowCabinetList] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // The demo has no model to read a typed answer: it offers the answers it recorded instead.
  const demo = isDemoMode();

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setAnswer(e.target.value);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      // Limit max height to roughly 5 lines (120px) before scrolling
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isSubmitting && (answer.trim() || selectedFileIds.length > 0)) {
        handleSubmit();
      }
    }
  };

  const handleSubmit = async (text = answer) => {
    if (!text.trim() && selectedFileIds.length === 0) return;
    setIsSubmitting(true);
    try {
      await source.submitContext(activity.id, text, selectedFileIds);
      setAnswer('');
      setSelectedFileIds([]);
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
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

    try {
      const res = await source.uploadToCabinet({
        file,
        description: `Direct upload for context: ${activity.subject}`,
      });
      
      if (res.success && res.item) {
        const newItemId = res.item.id;
        setSelectedFileIds(prev => {
          if (prev.includes(newItemId)) return prev;
          return [...prev, newItemId];
        });
      } else if (!res.success) {
        alert(res.error || 'Upload failed');
      }
    } catch (err) {
      console.error("Failed to upload file:", err);
    } finally {
      setIsUploading(false);
      // Reset input
      e.target.value = '';
    }
  };

  const toggleFile = (id: string) => {
    setSelectedFileIds(prev => 
      prev.includes(id) ? prev.filter(fId => fId !== id) : [...prev, id]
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
    <div className={`${styles.card} ${isInline ? styles.cardInline : ''}`}>
      {!isInline && (
        <>
          <div className={styles.header}>
            <div className={styles.tag}>
              <span>⚠️</span>
              <span>{activity.category}</span>
            </div>
            <span className={styles.timestamp}>{timeAgo(activity.timestamp)}</span>
          </div>
          <h4 className={styles.subject}>Context needed for "{activity.subject}"</h4>
        </>
      )}

      {activity.contextHistory && activity.contextHistory.length > 0 && (
        <div className={styles.contextHistory}>
          {activity.contextHistory.map((historyItem, idx) => (
            <div key={idx} className={styles.historyItem}>
              <span className={styles.checkIcon}>✓</span>
              <div className={styles.historyTextGroup}>
                <span className={styles.historyLabel}>You provided:</span>
                <span className={styles.historyText}>"{historyItem}"</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={styles.missingInfo}>
        <p className={styles.missingInfoText}>
          "{!(activity.missingContext || activity.description) || (activity.missingContext === 'null' && activity.description === 'null')
            ? 'I am missing some files or context needed to write a complete draft. Could you provide the details or upload the necessary documents below?'
            : (activity.missingContext || activity.description)}"
        </p>
      </div>

      {activity.draftBody && activity.draftBody.trim().length > 0 && (
        <div style={{ backgroundColor: '#f0f4f8', padding: '16px', borderRadius: '4px', margin: '0 24px 16px 24px', border: '1px solid #d9e2ec', color: '#334e68', fontSize: '14px', whiteSpace: 'pre-wrap', fontFamily: 'monospace' }}>
          <strong>📝 PROPOSED DRAFT:</strong><br /><br />
          {activity.draftBody}
        </div>
      )}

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

      {demo && (
        <div className={styles.suggestedAnswers}>
          <p className={styles.suggestedTitle}>
            {activity.suggestedAnswers?.length
              ? 'Demo: pick an answer to see the redraft G-worker recorded for it.'
              : 'Demo: this card has no recorded answers. Open "Why?" to see how G-worker got here.'}
          </p>
          {activity.suggestedAnswers?.map(suggestion => (
            <button
              key={suggestion.id}
              type="button"
              className={styles.suggestedAnswer}
              onClick={() => handleSubmit(suggestion.text)}
              disabled={isSubmitting}
            >
              {suggestion.text}
            </button>
          ))}
        </div>
      )}

      {!demo && <div className={styles.promptBar}>
        <textarea 
          ref={textareaRef}
          className={styles.textarea} 
          placeholder="Answer G-worker..." 
          value={answer}
          onChange={handleTextareaChange}
          onKeyDown={handleKeyDown}
          disabled={isSubmitting}
          rows={1}
        />
        
        <div className={styles.promptActions}>
          <div className={styles.promptSecondaryActions}>
            <button 
              className={styles.iconBtn}
              onClick={() => setShowCabinetList(!showCabinetList)}
              title="Add from Cabinet"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
              </svg>
            </button>
            <label className={`${styles.iconBtn} ${isUploading ? styles.disabled : ''}`} title="Upload File">
              {isUploading ? (
                <svg className={styles.spinner} style={{ color: 'var(--color-amber)' }} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10"></circle>
                  <polyline points="12 6 12 12 16 14"></polyline>
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
                </svg>
              )}
              <input type="file" onChange={handleDirectUpload} style={{ display: 'none' }} disabled={isUploading} />
            </label>
          </div>

          <button 
            className={`${styles.btnSend} ${isSubmitting ? styles.loading : ''}`} 
            onClick={() => handleSubmit()}
            disabled={isSubmitting || (!answer.trim() && selectedFileIds.length === 0)}
            title="Answer G-worker"
            style={{ width: 'auto', padding: '0 16px', borderRadius: '4px', fontWeight: 'bold' }}
          >
            {isSubmitting ? 'Sending...' : 'Answer G-worker'}
          </button>
        </div>
      </div>}

      {!demo && showCabinetList && (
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

      <TracePanel trace={activity.trace} />
    </div>
  );
}
