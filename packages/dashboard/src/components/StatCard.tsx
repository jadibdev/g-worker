import styles from '../styles/components/stat-card.module.css';

interface StatCardProps {
  label: string;
  number: number;
  period: string;
  highlight?: boolean;
}

export default function StatCard({ label, number, period, highlight }: StatCardProps) {
  return (
    <div className={`${styles.card} ${highlight ? styles.highlight : ''}`}>
      <span className={styles.label}>{label}</span>
      <span className={styles.number}>{number}</span>
      <span className={styles.period}>{period}</span>
    </div>
  );
}
