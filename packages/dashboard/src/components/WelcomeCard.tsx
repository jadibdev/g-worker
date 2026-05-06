import styles from '../styles/components/welcome-card.module.css';

export default function WelcomeCard() {
  return (
    <div className={styles.card}>
      <h3 className={styles.title}>Your worker is getting started.</h3>
      <p className={styles.body}>
        I'm scanning your inbox to understand your business context. Your first draft will appear here shortly.
      </p>
      <div className={styles.pulseContainer}>
        <span className={styles.dot}></span>
      </div>
    </div>
  );
}
