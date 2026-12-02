import React, { useState, useRef } from 'react';
import styles from '../styles/components/email-thread-card.module.css';
import ContextRequestCard from './ContextRequestCard';
import TracePanel from './TracePanel';
import { useDataSource } from '../data/DashboardDataProvider';
import type { CabinetItem, DashboardActivity } from '../data/types';
import { findSentActivity, resolveThreadDraft } from '../lib/threadDraft';
import type { DraftEdit } from '../lib/threadDraft';

interface EmailThreadCardProps {
  activities: DashboardActivity[];
  cabinetItems: CabinetItem[];
  /** What the user typed over the draft, if anything; `onDraftEdit(undefined)` drops it. */
  draftEdit?: DraftEdit;
  onDraftEdit: (edit: DraftEdit | undefined) => void;
}

export default function EmailThreadCard({ activities, cabinetItems, draftEdit, onDraftEdit }: EmailThreadCardProps) {
  const source = useDataSource();
  const cardRef = useRef<HTMLDivElement>(null);
  // Assuming all activities in a thread share the same sender/subject/body
  const baseActivity = activities[0];
  
  const [isCorrecting, setIsCorrecting] = useState(false);
  const [correction, setCorrection] = useState('');
  const [status, setStatus] = useState<'idle' | 'saved' | 'sending' | 'sent'>('idle');
  const [isApproved, setIsApproved] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  const contextNeededActivity = activities.find(a => a.type === 'context_needed');
  const sentActivity = findSentActivity(activities);
  const { draftActivity, draftText } = resolveThreadDraft(activities, draftEdit);
  const isSent = isApproved || status === 'sent' || !!sentActivity;

  // Nothing else is shown for a thread without an Amber card or a draft, so its trace goes under the email.
  const orphanTrace = !draftActivity && !contextNeededActivity ? activities.find(a => a.trace)?.trace : undefined;

  const draftTextareaRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (draftTextareaRef.current) {
      draftTextareaRef.current.style.height = 'auto';
      draftTextareaRef.current.style.height = `${draftTextareaRef.current.scrollHeight}px`;
    }
  }, [draftText, isExpanded]);

  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (draftActivity) onDraftEdit({ activityId: draftActivity.id, text: e.target.value });
    if (draftTextareaRef.current) {
      draftTextareaRef.current.style.height = 'auto';
      draftTextareaRef.current.style.height = `${draftTextareaRef.current.scrollHeight}px`;
    }
  };

  const handlePositive = async () => {
    if (draftActivity) {
      try {
        setStatus('sending');
        await source.approveAndSendDraft(draftActivity.id, draftText);
        onDraftEdit(undefined);
        setIsApproved(true);
        setStatus('sent');
        
        // After state updates and the card collapses, scroll back to the top of the card
        setTimeout(() => {
          if (cardRef.current) {
            const y = cardRef.current.getBoundingClientRect().top + window.scrollY - 100; // 100px offset for header
            window.scrollTo({ top: y, behavior: 'smooth' });
          }
        }, 50);
      } catch (err) {
        console.error("Failed to send draft:", err);
        setStatus('idle');
      }
    }
  };

  const [isSavingRule, setIsSavingRule] = useState(false);

  const handleSaveCorrection = async () => {
    if (!correction.trim() || !draftActivity) return;
    setIsSavingRule(true);
    try {
      await source.submitCorrection(draftActivity.id, correction);
      setIsCorrecting(false);
      setCorrection('');
      setStatus('saved');
      setTimeout(() => setStatus('idle'), 2000);
    } finally {
      setIsSavingRule(false);
    }
  };

  const [showEmailBody, setShowEmailBody] = useState(false);

  const formatDate = (isoString?: string) => {
    if (!isoString) return '';
    const date = new Date(isoString);
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }).format(date);
  };

  return (
    <div className={styles.threadContainer} ref={cardRef}>
      <div className={styles.emailCard}>
        <div className={styles.emailHeaderRow}>
          <div style={{ width: '100%' }}>
            <div className={styles.emailHeader}>
              <span className={styles.sender}>FROM: {baseActivity.sender || "Unknown Sender"}</span>
              {baseActivity.timestamp && (
                <>
                  <span className={styles.dotSeparator}>•</span>
                  <span className={styles.timestamp}>{formatDate(baseActivity.timestamp)}</span>
                </>
              )}
            </div>
            <h3 className={styles.subject}>{baseActivity.subject || "No Subject"}</h3>
            <div className={styles.emailSnippet}>
              {baseActivity.body || "No email body available."}
            </div>
          </div>
        </div>
      </div>

      <TracePanel trace={orphanTrace} />

      {contextNeededActivity && !isSent && (
        <>
          <div className={styles.stateWrapper} style={{ backgroundColor: '#EDF3F7', color: '#596574', padding: '8px 12px', borderRadius: '6px', marginBottom: '12px' }}>
            <div className={styles.stateLabel} style={{ margin: 0, color: '#596574' }}>G-WORKER IS PREPARING THE WORK</div>
          </div>
          <div className={styles.stateWrapper}>
            <div className={styles.stateLabel}>CONTEXT MISSING</div>
            <ContextRequestCard activity={contextNeededActivity} cabinetItems={cabinetItems} isInline={true} />
          </div>
        </>
      )}

      {draftActivity && (
        <>
          <div className={styles.stateWrapper} style={!isSent ? { backgroundColor: '#EDF3F7', color: '#596574', padding: '8px 12px', borderRadius: '6px', marginBottom: '12px' } : {}}>
            <div className={styles.stateLabel} style={!isSent ? { margin: 0, color: '#596574' } : {}}>
              {isSent ? 'G-WORKER HAS FINISHED ITS WORK' : 'G-WORKER IS PREPARING THE WORK'}
            </div>
          </div>
          
          <div className={styles.stateWrapper}>
            <div className={styles.stateLabel}>CONTEXT FOUND</div>
            <div className={styles.contextFoundCard}>
              <p>Relevant knowledge applied to draft.</p>
            </div>
          </div>

          <div className={styles.stateWrapper}>
            <div className={styles.draftCard}>
              {baseActivity.missingContext && (
                <div style={{ backgroundColor: '#fff8e1', padding: '12px', borderRadius: '4px', marginBottom: '16px', border: '1px solid #ffe082', color: '#8f6a00', fontSize: '14px' }}>
                  <strong>⚠️ AI Note:</strong> {baseActivity.missingContext}
                </div>
              )}
              <div className={styles.draftHeader}>
                <span className={styles.draftLabel}>
                  {isSent ? 'DRAFT SENT • APPROVED BY YOU' : 'DRAFT PREPARED • AWAITING YOUR APPROVAL'}
                </span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={styles.sendIcon}>
                  <line x1="22" y1="2" x2="11" y2="13"></line>
                  <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                </svg>
              </div>
              <div className={styles.draftActions}>
                {isSent ? (
                  <button className={`${styles.pillBtn} ${styles.approved}`} disabled>✓ Sent</button>
                ) : status === 'saved' ? (
                  <span className={styles.savedBadge}>✓ Saved</span>
                ) : (
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button className={`${styles.pillBtn} ${styles.approve}`} onClick={() => setIsExpanded(!isExpanded)} title="Review Draft">
                      Review Draft
                    </button>
                    <button className={`${styles.pillBtn} ${styles.teach}`} onClick={handlePositive} disabled={status === 'sending'} title="Approve & Send">
                      {status === 'sending' ? 'Sending...' : 'Approve & Send'}
                    </button>
                  </div>
                )}
              </div>
              
              {isExpanded && !isSent && (
                <div className={styles.expandedDraftView}>
                  <div className={styles.originalEmailSection}>
                    <h5 className={styles.sectionLabel}>ORIGINAL EMAIL</h5>
                    <div className={styles.originalEmailBody}>
                      {baseActivity.body || "No email body available."}
                    </div>
                  </div>
                  
                  <div className={styles.draftEditorSection}>
                    <h5 className={styles.sectionLabel}>G-WORKER DRAFT</h5>
                    <textarea 
                      ref={draftTextareaRef}
                      className={styles.draftTextarea}
                      value={draftText}
                      onChange={handleDraftChange}
                      rows={1}
                    />
                    {draftActivity.attachments && draftActivity.attachments.length > 0 && (
                      <div className={styles.attachmentsList}>
                        {draftActivity.attachments.map(a => (typeof a === 'string' ? a : a.filename)).map((filename) => (
                          <span key={filename} className={styles.attachmentPill}>📎 {filename}</span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className={styles.expansionActions}>
                    <button className={`${styles.pillBtn} ${styles.teach}`} onClick={() => setIsCorrecting(!isCorrecting)} title="Teach G-worker">
                      🎓 Teach G-worker
                    </button>
                    <button className={`${styles.pillBtn} ${styles.approve}`} onClick={handlePositive} disabled={status === 'sending'}>
                      {status === 'sending' ? 'Sending...' : '🚀 Approve & Send'}
                    </button>
                  </div>
                </div>
              )}

              {isCorrecting && (
                <div className={styles.correctionBox}>
                  <textarea
                    className={styles.input}
                    placeholder="What should G-worker know for next time?"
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

              <TracePanel trace={draftActivity.trace} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
