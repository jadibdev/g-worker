import styles from '../styles/components/logo.module.css';

export default function Logo() {
  return (
    <a href="/" className={styles.logo}>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="28" height="28" className={styles.mark}>
        <rect width="100" height="100" rx="22" fill="#1C2024" />
        <path d="M70 33 A25 25 0 1 0 75 52 H54" fill="none" stroke="#fff" strokeWidth="12" />
      </svg>
      <span>G-worker</span>
    </a>
  );
}
