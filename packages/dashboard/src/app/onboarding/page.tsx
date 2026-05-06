'use client';

import Logo from '../../components/Logo';
import GoogleSignInButton from '../../components/GoogleSignInButton';
import TrustBadge from '../../components/TrustBadge';
import styles from '../../styles/pages/onboarding.module.css';

export default function Onboarding() {
  const handleSignIn = () => {
    // Scaffolded Auth - will be connected later
    window.location.href = '/api/auth/google';
  };

  return (
    <div className={styles.container}>
      <div className={styles.content}>
        <div className={styles.logoWrapper}>
          <Logo />
        </div>
        
        <h2 className={styles.headline}>Connect your Gmail</h2>
        <p className={styles.subtext}>
          We'll analyze your incoming emails and create draft replies for your review. You approve every draft before it sends.
        </p>

        <div className={styles.ctaWrapper}>
          <GoogleSignInButton onClick={handleSignIn} />
        </div>

        <div className={styles.trustTrio}>
          <TrustBadge text="Minimum permissions only" delayIndex={0} />
          <TrustBadge text="Your data stays in Google" delayIndex={1} />
          <TrustBadge text="Disconnect anytime" delayIndex={2} />
        </div>

        <p className={styles.legal}>
          By connecting, you agree to our <a href="#">Privacy Policy</a>
        </p>
      </div>
    </div>
  );
}
