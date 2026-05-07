import { useState } from 'react';
import styles from '../styles/components/context-review.module.css';

interface ContextReviewCardProps {
  businessContext: any;
  onSave: (updatedContext: any) => void;
}

export default function ContextReviewCard({ businessContext, onSave }: ContextReviewCardProps) {
  const [context, setContext] = useState({
    businessDescription: businessContext.businessDescription || '',
    signOff: businessContext.signOff || '',
    keyInstructions: (businessContext.keyInstructions || []).join(', ')
  });

  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});

  const handleToggleEdit = (field: string) => {
    setEditing(prev => ({ ...prev, [field]: !prev[field] }));
    if (!editing[field]) {
      setConfirmed(prev => ({ ...prev, [field]: false }));
    }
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
      source: 'user-confirmed'
    });
  };

  const renderField = (id: string, label: string, icon: string, value: string, isMultiline = false) => (
    <div className={styles.section}>
      <div className={styles.label}>
        {icon} {label}
        {confirmed[id] && <span className={styles.confirmedBadge}>✓ Verified</span>}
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
        {!editing[id] && !confirmed[id] && (
          <button className={styles.btnCorrect} onClick={() => handleConfirm(id)}>
            ✓ Correct
          </button>
        )}
        <button className={styles.btn} onClick={() => handleToggleEdit(id)}>
          {editing[id] ? 'Done' : '✏️ Edit'}
        </button>
      </div>
    </div>
  );

  return (
    <div className={styles.card}>
      <p className={styles.intro}>
        Your worker has been learning about your business history. Here's what it picked up — please confirm or refine these details.
      </p>

      {renderField('businessDescription', 'Business Description', '📋', context.businessDescription, true)}
      {renderField('signOff', 'Typical Sign-off', '✍️', context.signOff)}
      {renderField('keyInstructions', 'Key Rules / Patterns', '❓', context.keyInstructions, true)}

      <div className={styles.footer}>
        <button className={styles.btnSubmit} onClick={handleSave}>
          Confirm & Start Drafting
        </button>
      </div>
    </div>
  );
}
