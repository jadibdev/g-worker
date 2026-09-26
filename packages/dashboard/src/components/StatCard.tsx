import styles from '../styles/components/stat-card.module.css';

interface StatCardProps {
  label: string;
  number: number;
  period: string;
  highlight?: boolean;
  color?: 'blue' | 'amber' | 'green';
}

export default function StatCard({ label, number, period, highlight, color = 'blue' }: StatCardProps) {
  const colorClass = styles[color] || styles.blue;
  return (
    <div className={`${styles.card} ${highlight ? styles.highlight : ''} ${colorClass}`}>
      <span className={styles.label}>{label}</span>
      <span className={styles.number}>{number}</span>
      <span className={styles.period}>{period}</span>
    </div>
  );
}
