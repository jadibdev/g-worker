import styles from '../styles/components/welcome-card.module.css';

interface WelcomeCardProps {
  isWorkerLive?: boolean;
}

export default function WelcomeCard({ isWorkerLive }: WelcomeCardProps) {
  return (
    <div className={styles.card}>
      <h3 className={styles.title}>
        {isWorkerLive ? "The Foundational Intern is live." : "Waiting for intern to come online..."}
      </h3>
      <p className={styles.body}>
        {isWorkerLive 
          ? "Your intern is now monitoring your inbox for leads and support requests. Drafts will appear below as they are created."
          : "The intern process is currently stopped. Once you start the worker in your terminal, it will begin monitoring your Gmail."}
      </p>
      <div className={styles.pulseContainer}>
        <span className={isWorkerLive ? styles.dot : styles.dotOffline}></span>
      </div>
    </div>
  );
}
