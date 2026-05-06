import { ReactNode } from 'react';
import styles from '../styles/components/settings-card.module.css';

interface SettingsCardProps {
  title: string;
  children: ReactNode;
  subText?: string;
}

export default function SettingsCard({ title, children, subText }: SettingsCardProps) {
  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>{title}</h3>
        {subText && <p className={styles.subText}>{subText}</p>}
      </div>
      <div className={styles.content}>
        {children}
      </div>
    </div>
  );
}
