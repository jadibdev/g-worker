import styles from '../styles/components/welcome-card.module.css';

interface WelcomeCardProps {
  isWorkerLive?: boolean;
}

export default function WelcomeCard({ isWorkerLive }: WelcomeCardProps) {
  return (
    <div className={styles.card}>
      <h3 className={styles.title}>
        {isWorkerLive ? "The Foundational Worker is live." : "Waiting for worker to come online..."}
      </h3>
      <p className={styles.body}>
        {isWorkerLive 
          ? "Your worker is now monitoring your inbox for leads and support requests. Drafts will appear below as they are created."
          : "The worker process is currently stopped. Once you start the worker in your terminal, it will begin monitoring your Gmail."}
      </p>
      <div className={styles.pulseContainer}>
        <span className={isWorkerLive ? styles.dot : styles.dotOffline}></span>
      </div>
    </div>
  );
}
