import styles from '../styles/components/trust-badge.module.css';

export default function TrustBadge({ text, delayIndex = 0 }: { text: string, delayIndex?: number }) {
  return (
    <div className={styles.badge} style={{ animationDelay: `${delayIndex * 100}ms` }}>
      <span className={styles.check}>✓</span>
      {text}
    </div>
  );
}
