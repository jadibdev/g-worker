'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import PricingModal from '../../components/PricingModal';
import styles from '../../styles/pages/settings.module.css';
import { getMetadata, updateWorkerStatus, updateTone, disconnectClient, requestUpgradeDraft, getBillingDetails, createCustomerPortalSession } from '../actions';

export default function Settings() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const [workerActive, setWorkerActive] = useState(true);
  const [tone, setTone] = useState('Professional & Warm');

  const [isWorkerLive, setIsWorkerLive] = useState(false);
  const [email, setEmail] = useState('');
  const [draftsCreated, setDraftsCreated] = useState(0);
  const [trialStartedAt, setTrialStartedAt] = useState<number>(0);
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftSuccess, setDraftSuccess] = useState(false);
  const [isPricingModalOpen, setIsPricingModalOpen] = useState(false);
  const [accessStatus, setAccessStatus] = useState<string>('');
  const [billingDetails, setBillingDetails] = useState<any>(null);
  const [isManagingBilling, setIsManagingBilling] = useState(false);

  useEffect(() => {
    const fetchData = () => {
      getMetadata().then(data => {
        if (data && data.refreshToken) {
          setIsAuthenticated(true);
          setWorkerActive(data.workerActive ?? true);
          setIsWorkerLive(data.isWorkerLive ?? false);
          setTone(data.tone || 'Professional & Warm');
          setEmail(data.email || 'user@example.com');
          setDraftsCreated(data.draftsCreated || 0);
          setTrialStartedAt(data.trialStartedAt ? new Date(data.trialStartedAt).getTime() : 0);
          setAccessStatus(data.status || '');
          
          if (data.status === 'hired') {
            getBillingDetails().then(bd => {
              if (bd) setBillingDetails(bd);
            });
          }
        } else {
          setIsAuthenticated(false);
        }
        setIsLoading(false);
      });
    };

    fetchData();
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, []);

  const handleToggleWorker = async (active: boolean) => {
    setWorkerActive(active);
    await updateWorkerStatus(active);
  };

  const handleToneChange = async (newTone: string) => {
    setTone(newTone);
    await updateTone(newTone);
  };

  const handleSignOut = async () => {
    try {
      await disconnectClient();
      // Force immediate redirect to clear any stale state
      window.location.replace('/');
    } catch (err) {
      console.error("Sign out failed:", err);
      alert("Failed to sign out. Please try again.");
    }
  };

  const handleManageBilling = async () => {
    try {
      setIsManagingBilling(true);
      const url = await createCustomerPortalSession();
      if (url) window.location.href = url;
    } catch (err: any) {
      console.error('Failed to open billing portal:', err);
      if (err && err.message && err.message.includes('LEGACY_ACCOUNT')) { alert('As a legacy founding member, you do not require a billing portal. Thank you for your early support!'); } else { alert('Could not open billing portal. Please try again.'); }
      setIsManagingBilling(false);
    }
  };

  const handleUpgrade = async () => {
    setIsPricingModalOpen(true);
  };

  if (isLoading) return (
      <div className={styles.layout}>
        <Sidebar agentActive={false} onToggleAgent={async () => {}} disabled={true} />
        <main className={styles.main} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ opacity: 0.5, fontFamily: 'var(--font-mono)', fontSize: '14px', color: 'var(--color-support-copy)' }}>Loading...</div>
        </main>
      </div>
    );

  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;
  const daysRemaining = Math.max(0, 14 - Math.floor(daysPassed));
  const timeProgress = ((14 - daysRemaining) / 14) * 100;
  const draftsProgress = (draftsCreated / 50) * 100;

  const isExpiredByDrafts = draftsCreated >= 50;
  const isExpiredByDays = daysPassed > 14;
  const isTrialExpired = isAuthenticated && accessStatus !== 'hired' && (isExpiredByDrafts || isExpiredByDays);
  const isHired = accessStatus === 'hired';

  return (
    <div className={styles.layout}>
      <Sidebar 
        agentActive={isAuthenticated && (!isTrialExpired || isHired) ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated || (isTrialExpired && !isHired)} 
        isWorkerLive={isWorkerLive}
      />
      
      <main className={styles.main}>
        <PricingModal 
          isOpen={isPricingModalOpen} 
          onClose={() => setIsPricingModalOpen(false)} 
        />
        <h2 className={styles.pageTitle}>Settings</h2>

        <div className={styles.cardStack}>
          {/* Card 1: Worker Plan & Limits */}
          <SettingsCard title="EMPLOYMENT STATUS">
            <div className={styles.planHeader}>
              <div className={styles.planTitleWrapper}>
                <div className={styles.planTitle}>
                  G-Worker 
                  <span className={isHired ? styles.planBadgeSuccess : (isTrialExpired ? styles.planBadgeSuccess : styles.planBadge)}>
                    {isHired ? 'FULL-TIME' : (isTrialExpired ? 'READY FOR HIRE' : 'PROBATION')}
                  </span>
                </div>
                <p className={styles.planDesc}>
                  {isHired
                    ? "Your colleague is actively deployed as a full-time G-Worker, operating with unlimited email drafting capacity."
                    : (isTrialExpired 
                        ? "Your colleague has successfully completed its probation period. It is now ready for full-time deployment. Please finalize its employment status to resume email drafting."
                        : "Your colleague is currently operating in early-access probation mode. It will analyze incoming emails and draft contextual responses based on your business knowledge and Cabinet."
                      )
                  }
                </p>
                {!isHired && isTrialExpired && (
                  draftSuccess ? (
                    <div className={styles.upgradeSuccess}>
                      <span className={styles.successIcon}>✓</span>
                      <div>
                        <strong>Upgrade Requested!</strong>
                        <p>Your request has been sent to the PlainTextOps team. We will get back to you shortly.</p>
                      </div>
                    </div>
                  ) : (
                    <button 
                      className={styles.upgradeBtn}
                      onClick={handleUpgrade}
                      disabled={isDrafting}
                    >
                      {isDrafting ? 'Drafting Request...' : 'Upgrade to Full-Time'}
                    </button>
                  )
                )}
              </div>
            </div>

            {isHired ? (
              <div className={styles.billingSection}>
                <div className={styles.billingInfo}>
                  <div className={styles.billingItem}>
                    <span className={styles.billingLabel}>Current Plan</span>
                    <span className={styles.billingValue}>
                      {billingDetails ? `${billingDetails.planName} ($${billingDetails.price}/${billingDetails.planName === 'Annual' ? 'yr' : 'mo'})` : 'Loading...'}
                    </span>
                  </div>
                  <div className={styles.billingItem}>
                    <span className={styles.billingLabel}>{billingDetails?.cancelAtPeriodEnd ? 'Cancels On' : 'Next Payment'}</span>
                    <span className={styles.billingValue} style={billingDetails?.cancelAtPeriodEnd ? { color: '#ef4444' } : {}}>
                      {billingDetails ? new Date(billingDetails.currentPeriodEnd).toLocaleDateString() : 'Loading...'}
                    </span>
                  </div>
                </div>
                <button 
                  className={styles.manageBillingBtn} 
                  onClick={handleManageBilling}
                  disabled={isManagingBilling}
                >
                  {isManagingBilling ? 'Opening Portal...' : 'Manage Billing'}
                </button>
              </div>
            ) : (
              <div className={styles.statsGrid}>
                <div className={styles.statBox}>
                  <div className={styles.statHeader}>
                    <span className={styles.statLabel}>Time Remaining</span>
                    <span className={styles.statValue}>{daysRemaining} <span className={styles.statLimit}>/ 14 Days</span></span>
                  </div>
                  <div className={styles.progressBarBg}>
                    <div className={styles.progressBarFill} style={{ width: `${Math.min(100, timeProgress)}%` }} />
                  </div>
                </div>

                <div className={styles.statBox}>
                  <div className={styles.statHeader}>
                    <span className={styles.statLabel}>Drafts Generated</span>
                    <span className={styles.statValue}>{draftsCreated} <span className={styles.statLimit}>/ 50 Emails</span></span>
                  </div>
                  <div className={styles.progressBarBg}>
                    <div className={styles.progressBarFill} style={{ width: `${Math.min(100, draftsProgress)}%` }} />
                  </div>
                </div>
              </div>
            )}
          </SettingsCard>

          {/* Card 2: Connection */}
          <SettingsCard title="CONNECTION">
            {isAuthenticated ? (
              <>
                <div className={styles.connectionRow}>
                  <StatusDot status="active" label="Gmail connected" />
                  <span className={styles.email}>{email}</span>
                </div>
                <div className={styles.disconnectWrapper}>
                  <button className={styles.disconnectBtn} onClick={handleSignOut}>Sign Out</button>
                  <p className={styles.disconnectText}>
                    Signing out removes G-worker access to your Gmail. Your learned context and existing drafts are preserved.
                  </p>
                </div>
              </>
            ) : (
              <div className={styles.connectionRow}>
                <StatusDot status="paused" label="Not connected" />
                <span className={styles.email}>Sign in to connect your G-worker</span>
              </div>
            )}
          </SettingsCard>
        </div>
      </main>
    </div>
  );
}



