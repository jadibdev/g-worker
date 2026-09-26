import React, { useState } from 'react';
import styles from '../styles/components/PricingModal.module.css';

export default function PricingModal({ isOpen, onClose }: { isOpen: boolean, onClose: () => void }) {
  const [loadingPlan, setLoadingPlan] = useState<'monthly' | 'annual' | null>(null);

  if (!isOpen) return null;

  const handleCheckout = async (planType: 'monthly' | 'annual') => {
    setLoadingPlan(planType);
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planType }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        alert('Checkout failed: ' + (data.error || 'Unknown error'));
        setLoadingPlan(null);
      }
    } catch (err) {
      console.error(err);
      alert('Error initiating checkout');
      setLoadingPlan(null);
    }
  };

  return (
    <div className={styles.overlay}>
      <div className={styles.modal}>
        <button 
          onClick={onClose}
          className={styles.closeButton}
        >
          &times;
        </button>
        <div className={styles.header}>
          <h2 className={styles.title}>Upgrade to Full-Time</h2>
          <p className={styles.description}>
            Hire your G-Worker full-time to autonomously manage your inbox and streamline your communications.
          </p>
        </div>

        <div className={styles.featureList}>
          <div className={styles.featureItem}>
            <span className={styles.featureIcon}>✓</span>
            <span><strong>Intelligent Triage:</strong> Automatically categorizes incoming emails so you only see what matters.</span>
          </div>
          <div className={styles.featureItem}>
            <span className={styles.featureIcon}>✓</span>
            <span><strong>Drafting & Answering:</strong> Generates highly contextual draft responses using your company knowledge base.</span>
          </div>
          <div className={styles.featureItem}>
            <span className={styles.featureIcon}>✓</span>
            <span><strong>Decision Making (Judge):</strong> Autonomously decides the best course of action for each email thread.</span>
          </div>
          <div className={styles.featureItem}>
            <span className={styles.featureIcon}>✓</span>
            <span><strong>Safe Execution:</strong> Prepares drafts for your review. Never sends an email without your explicit approval.</span>
          </div>
        </div>
        
        <div className={styles.actions}>
          <div className={styles.planCard}>
            <div className={styles.planName}>Monthly</div>
            <div className={styles.planPrice}>$397<span className={styles.planPriceSmall}>/mo</span></div>
            <div className={styles.planSubtext}>Billed monthly</div>
            <button 
              onClick={() => handleCheckout('monthly')}
              disabled={loadingPlan !== null}
              className={`${styles.button} ${styles.monthlyButton}`}
            >
              {loadingPlan === 'monthly' ? 'Loading...' : 'Select Monthly'}
            </button>
          </div>
          
          <div className={`${styles.planCard} ${styles.annualCard}`}>
            <div className={styles.saveBadge}>SAVE 24%</div>
            <div className={styles.planName}>Annual</div>
            <div className={styles.planPrice}>$300<span className={styles.planPriceSmall}>/mo</span></div>
            <div className={styles.planSubtext}>Billed $3,600 yearly</div>
            <button 
              onClick={() => handleCheckout('annual')}
              disabled={loadingPlan !== null}
              className={`${styles.button} ${styles.annualButton}`}
            >
              {loadingPlan === 'annual' ? 'Loading...' : 'Select Annual'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
