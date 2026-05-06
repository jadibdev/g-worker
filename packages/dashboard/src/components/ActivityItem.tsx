import styles from '../styles/components/activity-item.module.css';

export type CategoryType = 'LEAD' | 'SUPPORT' | 'INQUIRY' | 'INTERNAL' | 'NEWSLETTER' | 'UNKNOWN';

interface ActivityItemProps {
  category: CategoryType;
  description: string;
  timestamp: string;
}

export default function ActivityItem({ category, description, timestamp }: ActivityItemProps) {
  return (
    <div className={styles.item}>
      <span className={`${styles.badge} ${styles[category.toLowerCase()]} `}>
        {category}
      </span>
      <span className={styles.description}>{description}</span>
      <span className={styles.timestamp}>{timestamp}</span>
    </div>
  );
}
