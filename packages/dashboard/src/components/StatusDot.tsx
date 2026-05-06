import styles from '../styles/components/status-dot.module.css';

interface StatusDotProps {
  status: 'active' | 'paused' | 'error';
  label?: string;
}

export default function StatusDot({ status, label }: StatusDotProps) {
  return (
    <div className={styles.container}>
      <span className={`${styles.dot} ${styles[status]}`}></span>
      {label && <span className={styles.label}>{label}</span>}
    </div>
  );
}
