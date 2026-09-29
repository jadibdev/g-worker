'use client';

import { useEffect } from 'react';
import styles from '../styles/components/intern-badge-modal.module.css';

interface InternBadgeModalProps {
  isOpen: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export default function InternBadgeModal({ isOpen, onConfirm, onClose }: InternBadgeModalProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <button className={styles.closeControl} onClick={onClose} aria-label="Close modal">
          ✕
        </button>
        
        <div className={styles.header}>
          <h3 className={styles.title}>Connect G-worker to Gmail</h3>
          <p className={styles.subtitle}>
            Google will ask you to review the access G-worker needs to prepare replies and find relevant context.
          </p>
        </div>

        <div className={styles.infoPanel}>
          <span className={styles.description}>
            <strong>Google may list permission to send email.</strong> G-worker will not send a drafted response without your approval.
          </span>
        </div>

        <div className={styles.actions}>
          <button className={styles.cancelBtn} onClick={onClose}>
            Cancel
          </button>
          <button className={styles.primaryBtn} onClick={onConfirm}>
            Continue to Google
          </button>
        </div>
      </div>
    </div>
  );
}