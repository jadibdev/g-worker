'use client';

import styles from '../styles/components/intern-badge-modal.module.css';

interface InternBadgeModalProps {
  isOpen: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export default function InternBadgeModal({ isOpen, onConfirm, onClose }: InternBadgeModalProps) {
  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <h3 className={styles.title}>Let's give your AI Intern their badge.</h3>
          <p className={styles.subtitle}>
            To be useful, your new intern needs access to the office. In the next step, you will be asked to grant them:
          </p>
        </div>

        <div className={styles.checklist}>
          <div className={styles.item}>
            <span className={styles.icon}>✅</span>
            <div className={styles.details}>
              <span className={styles.label}>A desk in the mailroom</span>
              <span className={styles.description}>Gmail access to read and draft emails</span>
            </div>
          </div>

          <div className={styles.item}>
            <span className={styles.icon}>✅</span>
            <div className={styles.details}>
              <span className={styles.label}>A key to the filing cabinet</span>
              <span className={styles.description}>Google Drive access to read context and pricing sheets</span>
            </div>
          </div>

          <div className={styles.item}>
            <span className={styles.icon}>✅</span>
            <div className={styles.details}>
              <span className={styles.label}>A view of the schedule</span>
              <span className={styles.description}>Calendar access to manage invites and prevent double-booking</span>
            </div>
          </div>
        </div>

        <div className={styles.actions}>
          <button className={styles.primaryBtn} onClick={onConfirm}>
            Hand over the badge
          </button>
          <button className={styles.cancelBtn} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
