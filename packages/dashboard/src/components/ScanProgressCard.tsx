import styles from '../styles/components/scan-progress.module.css';

interface ScanProgressCardProps {
  progress: number;
  status: string;
}

export default function ScanProgressCard({ progress, status }: ScanProgressCardProps) {
  const getStatusText = () => {
    if (progress < 25) return "Reading email history...";
    if (progress < 50) return "Building relationship map...";
    if (progress < 80) return "Sampling business context...";
    return "Finalizing business profile...";
  };

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <span className={styles.icon}>🔍</span>
        <h3 className={styles.title}>Getting to know your business</h3>
      </div>
      
      <p className={styles.subtitle}>
        Your worker is scanning your inbox history to understand your business context and relationships. This usually takes 2-3 minutes.
      </p>

      <div className={styles.progressSection}>
        <div className={styles.progressLabels}>
          <span className={styles.percentage}>{progress}%</span>
          <span className={styles.statusText}>{getStatusText()}</span>
        </div>
        <div className={styles.progressBar}>
          <div 
            className={styles.progressFill} 
            style={{ width: `${progress}%` }}
          ></div>
        </div>
      </div>

      <p className={styles.footerText}>
        Once complete, your worker will begin drafting with full context of your business operations and key relationships.
      </p>
    </div>
  );
}
