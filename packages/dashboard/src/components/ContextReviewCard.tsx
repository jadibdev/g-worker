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

  const handleToggleEdit = (field: string) => {
    setEditing(prev => ({ ...prev, [field]: !prev[field] }));
  };

  const handleChange = (field: string, value: string) => {
    setContext(prev => ({ ...prev, [field]: value }));
  };

  const handleSave = () => {
    onSave({
      ...businessContext,
      ...context,
      keyInstructions: context.keyInstructions.split(',').map(s => s.trim()).filter(Boolean),
      source: 'user-confirmed'
    });
  };

  return (
    <div className={styles.card}>
      <p className={styles.intro}>
        Your worker has been learning about your business history. Here's what it picked up — please confirm or refine these details.
      </p>

      <div className={styles.section}>
        <div className={styles.label}>📋 Business Description</div>
        {editing.businessDescription ? (
          <textarea 
            className={styles.input} 
            value={context.businessDescription} 
            onChange={e => handleChange('businessDescription', e.target.value)}
            rows={3}
          />
        ) : (
          <div className={styles.content}>{context.businessDescription || "Could not infer from inbox."}</div>
        )}
        <div className={styles.actions}>
          <button className={styles.btn} onClick={() => handleToggleEdit('businessDescription')}>
            {editing.businessDescription ? 'Done' : '✏️ Edit'}
          </button>
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.label}>✍️ Typical Sign-off</div>
        {editing.signOff ? (
          <input 
            className={styles.input} 
            value={context.signOff} 
            onChange={e => handleChange('signOff', e.target.value)}
          />
        ) : (
          <div className={styles.content}>{context.signOff || "Could not infer from inbox."}</div>
        )}
        <div className={styles.actions}>
          <button className={styles.btn} onClick={() => handleToggleEdit('signOff')}>
            {editing.signOff ? 'Done' : '✏️ Edit'}
          </button>
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.label}>❓ Key Rules / Patterns</div>
        {editing.keyInstructions ? (
          <textarea 
            className={styles.input} 
            value={context.keyInstructions} 
            onChange={e => handleChange('keyInstructions', e.target.value)}
            placeholder="e.g. Always offer free estimates, never commit to Friday installs"
            rows={2}
          />
        ) : (
          <div className={styles.content}>{context.keyInstructions || "No specific patterns found yet."}</div>
        )}
        <div className={styles.actions}>
          <button className={styles.btn} onClick={() => handleToggleEdit('keyInstructions')}>
            {editing.keyInstructions ? 'Done' : '✏️ Edit'}
          </button>
        </div>
      </div>

      <div className={styles.footer}>
        <button className={styles.btnSubmit} onClick={handleSave}>
          Confirm & Start Drafting
        </button>
      </div>
    </div>
  );
}
