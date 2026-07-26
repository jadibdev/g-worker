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
          <div className={styles.iconWrapper}>
            <div className={styles.badgeIcon}>🧑‍💻</div>
          </div>
          <h3 className={styles.title}>Let's give your Worker its badge.</h3>
          <p className={styles.subtitle}>
            In the next step, you will grant your new agent access to the mailroom:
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
