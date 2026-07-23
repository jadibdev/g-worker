'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import PillSelector from '../../components/PillSelector';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import styles from '../../styles/pages/settings.module.css';
import { getMetadata, updateWorkerStatus, updateTone, updateCategories, disconnectClient } from '../actions';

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

  useEffect(() => {
    const fetchData = () => {
      getMetadata().then(data => {
        if (data && data.refreshToken) {
          setIsAuthenticated(true);
          setWorkerActive(data.workerActive ?? true);
          setIsWorkerLive(data.isWorkerLive ?? false);
          setTone(data.tone || 'Professional & Warm');
          setEmail(data.email || 'user@example.com');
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

  if (isLoading) return <div className={styles.layout}></div>;

  return (
    <div className={styles.layout}>
      <Sidebar 
        agentActive={isAuthenticated ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated} 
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
                  Gmail Worker <span className={styles.planBadge}>Probation</span>
                </div>
                <p className={styles.planDesc}>
                  Your autonomous worker is currently operating in early-access probation mode. It will analyze incoming emails and draft contextual responses based on your business knowledge and Cabinet.
                </p>
              </div>
            </div>

            <div className={styles.statsGrid}>
              <div className={styles.statBox}>
                <div className={styles.statHeader}>
                  <span className={styles.statLabel}>Time Remaining</span>
                  <span className={styles.statValue}>12 <span className={styles.statLimit}>/ 14 Days</span></span>
                </div>
                <div className={styles.progressBarBg}>
                  <div className={styles.progressBarFill} style={{ width: `${(12/14)*100}%` }} />
                </div>
              </div>

              <div className={styles.statBox}>
                <div className={styles.statHeader}>
                  <span className={styles.statLabel}>Drafts Generated</span>
                  <span className={styles.statValue}>34 <span className={styles.statLimit}>/ 50 Emails</span></span>
                </div>
                <div className={styles.progressBarBg}>
                  <div className={styles.progressBarFill} style={{ width: `${(34/50)*100}%` }} />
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
