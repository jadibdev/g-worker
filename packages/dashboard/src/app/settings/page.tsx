'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import PricingModal from '../../components/PricingModal';
import InternBadgeModal from '../../components/InternBadgeModal';
import styles from '../../styles/pages/settings.module.css';
import { getMetadata, updateWorkerStatus, updateTone, disconnectClient, requestUpgradeDraft, getBillingDetails, createCustomerPortalSession } from '../actions';

export default function Settings() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [updateAvailable, setUpdateAvailable] = useState(false);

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
  const [showBadgeModal, setShowBadgeModal] = useState(false);

  useEffect(() => {
    const fetchData = () => {
      getMetadata().then(data => {
        if (data && data.hasRefreshToken) {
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
      }).catch((err: any) => {
      if (err?.message?.includes('UnrecognizedActionError') || err?.message?.includes('fetch failed')) {
        setUpdateAvailable(true);
      } else {
        console.error(err);
      }
      setIsLoading(false);
    });
    };

    fetchData();
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, []);

  const handleToggleWorker = async (active: boolean) => {
    try {
      setWorkerActive(active);
      await updateWorkerStatus(active);
    } catch (err: any) {
      if (err?.message?.includes('UnrecognizedActionError') || err?.message?.includes('fetch failed')) window.location.reload();
      else console.error(err);
    }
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
      {updateAvailable && (
        <div className={styles.updateBanner} style={{ position: 'fixed', top: 0, left: 0, right: 0, backgroundColor: 'var(--color-primary-accent)', color: 'white', padding: '12px', textAlign: 'center', zIndex: 10000, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px' }}>
          <span>A new version of Plaintext Ops is available.</span>
          <button onClick={() => window.location.reload()} style={{ padding: '6px 12px', cursor: 'pointer', backgroundColor: 'white', color: 'var(--color-primary-accent)', border: 'none', borderRadius: '6px', fontWeight: 'bold' }}>Refresh Now</button>
        </div>
      )}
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
      {updateAvailable && (
        <div className={styles.updateBanner} style={{ position: 'fixed', top: 0, left: 0, right: 0, backgroundColor: 'var(--color-primary-accent)', color: 'white', padding: '12px', textAlign: 'center', zIndex: 10000, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px' }}>
          <span>A new version of Plaintext Ops is available.</span>
          <button onClick={() => window.location.reload()} style={{ padding: '6px 12px', cursor: 'pointer', backgroundColor: 'white', color: 'var(--color-primary-accent)', border: 'none', borderRadius: '6px', fontWeight: 'bold' }}>Refresh Now</button>
        </div>
      )}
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
          {/* Card 1: Connection (if disconnected) */}
          {!isAuthenticated && (
            <SettingsCard title="CONNECTION">
              <div className={styles.connectionRowDisconnected}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <StatusDot status="paused" label="Not connected" />
                </div>
                <button className={styles.connectWorkspaceBtn} onClick={() => setShowBadgeModal(true)}>
                  Connect Gmail
                </button>
              </div>
            </SettingsCard>
          )}

          {/* Card 2: Worker Plan & Limits */}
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
                    ? "Your G-Worker is actively deployed full-time, operating with unlimited email drafting capacity."
                    : (isTrialExpired 
                        ? "Your G-Worker has successfully completed its probation period. It is now ready for full-time deployment. Please finalize its employment status to resume email drafting."
                        : "Your G-Worker is currently operating in early-access probation mode. It will analyze incoming emails and draft contextual responses based on your business knowledge and Cabinet."
                      )
                  }
                </p>
                {!isHired && isTrialExpired && (
                  draftSuccess ? (
                    <div className={styles.upgradeSuccess}>
                      <span className={styles.successIcon}>âœ“</span>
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
                    <span className={styles.billingLabel}>{billingDetails?.cancelAtPeriodEnd ? 'Cancels On' : (billingDetails && new Date(billingDetails.currentPeriodEnd).getFullYear() > 2090 ? 'Status' : 'Next Payment')}</span>
                      <span className={styles.billingValue} style={billingDetails?.cancelAtPeriodEnd ? { color: '#ef4444' } : {}}>
                        {billingDetails ? (new Date(billingDetails.currentPeriodEnd).getFullYear() > 2090 ? 'No upcoming payment' : new Date(billingDetails.currentPeriodEnd).toLocaleDateString()) : 'Loading...'}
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
              <div className={styles.statsCompactGrid}>
  <div className={styles.statCompactBox}>
    <span className={styles.statLabelCompact}>TIME REMAINING</span>
    <span className={styles.statValueCompact}>{daysRemaining} <span className={styles.statLimitCompact}>/ 14 Days</span></span>
  </div>
  <div className={styles.statCompactBox}>
    <span className={styles.statLabelCompact}>DRAFTS GENERATED</span>
    <span className={styles.statValueCompact}>{draftsCreated} <span className={styles.statLimitCompact}>/ 50 Emails</span></span>
  </div>
</div>
            )}
          </SettingsCard>

          {/* Card 2: Connection (if authenticated) */}
          {isAuthenticated && (
            <SettingsCard title="CONNECTION">
              <div className={styles.connectionRowConnected} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#366B4B', fontWeight: 600, fontSize: '15px' }}>
                    <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#366B4B' }}></div>
                    Gmail connected
                  </div>
                  <span className={styles.email} style={{ color: '#596574', fontWeight: 400 }}>{email}</span>
                </div>
                <div className={styles.disconnectWrapper} style={{ marginTop: '24px' }}>
                  <button className={styles.disconnectBtn} onClick={handleSignOut}>Disconnect Gmail</button>
                  <p className={styles.disconnectText}>
                    Disconnecting removes G-worker access to your Gmail. Your learned context and existing drafts are preserved.
                  </p>
                </div>
            </SettingsCard>
          )}
        </div>
            <InternBadgeModal isOpen={showBadgeModal} onConfirm={() => window.location.href = '/api/auth/google'} onClose={() => setShowBadgeModal(false)} />
    </main>
  </div>
);
}


