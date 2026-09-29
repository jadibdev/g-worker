import styles from '../styles/components/logo.module.css';

export default function Logo() {
  return (
    <a href="/" className={styles.logo}>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="28" height="28" className={styles.mark}>
        <rect width="100" height="100" fill="#1C2024" />
        <circle cx="56" cy="40" r="18" fill="none" stroke="#fff" strokeWidth="12" />
        <line x1="38" y1="22" x2="38" y2="80" stroke="#fff" strokeWidth="12" />
      </svg>
      <span>Plaintext Ops</span>
    </a>
  );
}