import styles from '../styles/components/logo.module.css';

export default function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`${styles.logo} ${small ? styles.small : ''}`}>
      <span className={styles.plain}>plaintext</span>
      <span className={styles.ops}>ops</span>
    </div>
  );
}
