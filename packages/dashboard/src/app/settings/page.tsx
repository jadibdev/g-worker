'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import InternBadgeModal from '../../components/InternBadgeModal';
import styles from '../../styles/pages/settings.module.css';
import { getMetadata, updateWorkerStatus, updateTone, disconnectClient } from '../actions';

export default function Settings() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [updateAvailable, setUpdateAvailable] = useState(false);

  const [workerActive, setWorkerActive] = useState(true);
  const [tone, setTone] = useState('Professional & Warm');

  const [isWorkerLive, setIsWorkerLive] = useState(false);
  const [email, setEmail] = useState('');
  const [draftsCreated, setDraftsCreated] = useState(0);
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

  return (
    <div className={styles.layout}>
      {updateAvailable && (
        <div className={styles.updateBanner} style={{ position: 'fixed', top: 0, left: 0, right: 0, backgroundColor: 'var(--color-primary-accent)', color: 'white', padding: '12px', textAlign: 'center', zIndex: 10000, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px' }}>
          <span>A new version of Plaintext Ops is available.</span>
          <button onClick={() => window.location.reload()} style={{ padding: '6px 12px', cursor: 'pointer', backgroundColor: 'white', color: 'var(--color-primary-accent)', border: 'none', borderRadius: '6px', fontWeight: 'bold' }}>Refresh Now</button>
        </div>
      )}
      <Sidebar 
        agentActive={isAuthenticated ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated} 
        isWorkerLive={isWorkerLive}
      />
      
      <main className={styles.main}>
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

          {/* Card 2: Usage */}
          {isAuthenticated && (
            <SettingsCard title="USAGE">
              <div className={styles.statsCompactGrid}>
                <div className={styles.statCompactBox}>
                  <span className={styles.statLabelCompact}>DRAFTS GENERATED</span>
                  <span className={styles.statValueCompact}>{draftsCreated}</span>
                </div>
              </div>
            </SettingsCard>
          )}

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


