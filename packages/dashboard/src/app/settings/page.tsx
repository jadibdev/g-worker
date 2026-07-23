'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import PillSelector from '../../components/PillSelector';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import styles from '../../styles/pages/settings.module.css';
import { getMetadata, updateWorkerStatus, updateTone, updateCategories, disconnectClient, requestUpgradeDraft } from '../actions';

export default function Settings() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const [workerActive, setWorkerActive] = useState(true);
  const [tone, setTone] = useState('Professional & Warm');
  
  const [categories, setCategories] = useState({
    lead: true,
    support: true,
    newsletter: false,
    internal: false,
    spam: false
  });

  const [isWorkerLive, setIsWorkerLive] = useState(false);
  const [email, setEmail] = useState('');
  const [draftsCreated, setDraftsCreated] = useState(0);
  const [trialStartedAt, setTrialStartedAt] = useState<number>(0);
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftSuccess, setDraftSuccess] = useState(false);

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
          if (data.upgradeRequested) {
            setDraftSuccess(true);
          }
          if (data.categories) setCategories(data.categories);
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

  const handleCategoryChange = async (key: string, value: boolean) => {
    const newCategories = { ...categories, [key]: value };
    setCategories(newCategories);
    await updateCategories(newCategories);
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

  const handleUpgrade = async () => {
    setIsDrafting(true);
    setDraftSuccess(false);
    try {
      await requestUpgradeDraft();
      setDraftSuccess(true);
    } catch (err) {
      console.error("Upgrade draft failed", err);
      alert("Failed to create the draft. Please try again or email support@plaintextops.com directly.");
    }
    setIsDrafting(false);
  };

  if (isLoading) return <div className={styles.layout}></div>;

  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;
  const daysRemaining = Math.max(0, 14 - Math.floor(daysPassed));
  const timeProgress = ((14 - daysRemaining) / 14) * 100;
  const draftsProgress = (draftsCreated / 50) * 100;

  const isExpiredByDrafts = draftsCreated >= 50;
  const isExpiredByDays = daysPassed > 14;
  const isTrialExpired = isAuthenticated && (isExpiredByDrafts || isExpiredByDays);

  return (
    <div className={styles.layout}>
      <Sidebar 
        agentActive={isAuthenticated && !isTrialExpired ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated || isTrialExpired} 
        isWorkerLive={isWorkerLive}
      />
      
      <main className={styles.main}>
        <h2 className={styles.pageTitle}>Settings</h2>

        <div className={styles.cardStack}>
          {/* Card 1: Worker Plan & Limits */}
          <SettingsCard title="WORKER & PLAN">
            <div className={styles.planHeader}>
              <div className={styles.planTitleWrapper}>
                <div className={styles.planTitle}>
                  Gmail Worker 
                  <span className={isTrialExpired ? styles.planBadgeSuccess : styles.planBadge}>
                    {isTrialExpired ? 'READY FOR HIRE' : 'PROBATION'}
                  </span>
                </div>
                <p className={styles.planDesc}>
                  {isTrialExpired 
                    ? "Your autonomous worker has successfully completed its probation period. It is now ready for full-time deployment. Please finalize its employment status to resume email drafting."
                    : "Your autonomous worker is currently operating in early-access probation mode. It will analyze incoming emails and draft contextual responses based on your business knowledge and Cabinet."}
                </p>
                {isTrialExpired && (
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
                    Signing out removes worker access to your Gmail. Your learned context and existing drafts are preserved.
                  </p>
                </div>
              </>
            ) : (
              <div className={styles.connectionRow}>
                <StatusDot status="paused" label="Not connected" />
                <span className={styles.email}>Sign in to connect your agent</span>
              </div>
            )}
          </SettingsCard>
        </div>
      </main>
    </div>
  );
}
