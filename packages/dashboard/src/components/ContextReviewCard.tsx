import { useState } from 'react';
import styles from '../styles/components/context-review.module.css';

interface ContextReviewCardProps {
  businessContext: any;
  onSave: (updatedContext: any) => void;
}

export default function ContextReviewCard({ businessContext, onSave }: ContextReviewCardProps) {
  const [context, setContext] = useState({
    businessName: businessContext.businessName || '',
    industry: businessContext.industry || '',
    businessDescription: businessContext.businessDescription || '',
    signOff: businessContext.signOff || '',
    keyInstructions: (businessContext.keyInstructions || []).join(', '),
    commonTopics: (businessContext.commonTopics || []).join(', ')
  });

  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});

  const handleToggleEdit = (field: string) => {
    setEditing(prev => ({ ...prev, [field]: !prev[field] }));
  };

  const handleConfirm = (field: string) => {
    setConfirmed(prev => ({ ...prev, [field]: true }));
    setEditing(prev => ({ ...prev, [field]: false }));
  };

  const handleChange = (field: string, value: string) => {
    setContext(prev => ({ ...prev, [field]: value }));
    setConfirmed(prev => ({ ...prev, [field]: false }));
  };

  const handleSave = () => {
    onSave({
      ...businessContext,
      ...context,
      keyInstructions: context.keyInstructions.split(',').map(s => s.trim()).filter(Boolean),
      commonTopics: context.commonTopics.split(',').map(s => s.trim()).filter(Boolean),
      source: 'user-confirmed'
    });
  };

  const renderField = (id: string, label: string, icon: string, value: string, isMultiline = false) => {
    const isUnknown = !value || value.toLowerCase() === 'unknown' || value === 'Could not infer.';
    
    return (
      <div className={styles.section}>
        <div className={styles.label}>
          <span className={styles.icon}>{icon}</span>
          {label}
          {confirmed[id] && <span className={styles.confirmedBadge}>Verified</span>}
        </div>
        {editing[id] ? (
          isMultiline ? (
            <textarea 
              className={styles.input} 
              value={value} 
              onChange={e => handleChange(id, e.target.value)}
              rows={3}
            />
          ) : (
            <input 
              className={styles.input} 
              value={value} 
              onChange={e => handleChange(id, e.target.value)}
            />
          )
        ) : (
          <div className={`${styles.content} ${confirmed[id] ? styles.confirmedContent : ''}`}>
            {value || "Could not infer."}
          </div>
        )}
        <div className={styles.actions}>
          {!editing[id] && !confirmed[id] && !isUnknown && (
            <button className={styles.btnCorrect} onClick={() => handleConfirm(id)}>
              Confirm
            </button>
          )}
          <button className={styles.btn} onClick={() => handleToggleEdit(id)}>
            {editing[id] ? 'Done' : (isUnknown ? 'Add Details' : 'Edit')}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Strategic Briefing</h3>
        <p className={styles.subtitle}>Your worker has completed a deep audit of your inbox. Here is the foundation it has built—please review and confirm these details to refine its drafting accuracy.</p>
      </div>

      <div className={styles.grid}>
        <div className={styles.column}>
          <h4 className={styles.groupTitle}>Identity</h4>
          {renderField('businessName', 'Business Name', '🏢', context.businessName)}
          {renderField('industry', 'Industry', '🏷️', context.industry)}
          {renderField('businessDescription', 'Detailed Profile', '📝', context.businessDescription, true)}
        </div>
        
        <div className={styles.column}>
          <h4 className={styles.groupTitle}>Intelligence</h4>
          {renderField('keyInstructions', 'Rules & Patterns', '🧠', context.keyInstructions, true)}
          {renderField('commonTopics', 'Common Topics', '💬', context.commonTopics, true)}
          {renderField('signOff', 'Signature Style', '✍️', context.signOff)}
        </div>
      </div>

      <div className={styles.footer}>
        <button className={styles.confirmAllBtn} onClick={handleConfirmAll} disabled={isSaving}>
          {isSaving ? 'Starting Worker...' : 'Confirm Foundation & Start Worker'}
        </button>
      </div>
    </div>
  );
}
