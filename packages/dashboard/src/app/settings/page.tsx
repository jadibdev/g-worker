'use client';

import { useState } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import KnowledgeCard from '../../components/KnowledgeCard';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import InternBadgeModal from '../../components/InternBadgeModal';
import styles from '../../styles/pages/settings.module.css';
import { useDashboardData } from '../../data/DashboardDataProvider';
import { isDemoMode } from '../../lib/demoMode';

export default function Settings() {
  const {
    isLoading,
    updateAvailable,
    client,
    workerActive,
    source,
    toggleWorker: handleToggleWorker,
  } = useDashboardData('settings');
  const isAuthenticated = !!client?.hasRefreshToken;
  const isWorkerLive = client?.isWorkerLive ?? false;
  const email = client?.email || 'user@example.com';
  const draftsCreated = client?.draftsCreated || 0;
  const [showBadgeModal, setShowBadgeModal] = useState(false);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteWord, setDeleteWord] = useState('');
  const [deleting, setDeleting] = useState(false);

  const handleDeleteMyData = async () => {
    setDeleting(true);
    try {
      await source.deleteMyData?.(deleteWord);
      window.location.replace('/');
    } catch (err) {
      console.error("Delete my data failed:", err);
      alert("Could not delete your data. Nothing was lost; please try again.");
      setDeleting(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await source.disconnect();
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
          <span>A new version of G-worker is available.</span>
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
          <span>A new version of G-worker is available.</span>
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

          {/* Demo: no Gmail behind it; the visitor can start over instead of disconnecting. */}
          {isAuthenticated && isDemoMode() && (
            <SettingsCard title="DEMO">
              <div className={styles.connectionRowConnected} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <StatusDot status="paused" label="Sample inbox, no Gmail connected" />
                <span className={styles.email} style={{ color: '#596574', fontWeight: 400 }}>{email}</span>
              </div>
              <div className={styles.disconnectWrapper} style={{ marginTop: '24px' }}>
                <button className={styles.disconnectBtn} onClick={() => source.reset?.()}>Reset demo</button>
                <p className={styles.disconnectText}>
                  Your changes live in this browser only. Reset brings back the recorded inbox.
                </p>
              </div>
            </SettingsCard>
          )}

          {/* Card 2: Connection (if authenticated) */}
          {isAuthenticated && !isDemoMode() && (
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

          {/* Once the first scan has learned it. Saving it any earlier would skip that scan. */}
          {isAuthenticated && (client?.businessContext || client?.scanStatus === 'complete') && (
            <KnowledgeCard context={client.businessContext} onSave={form => source.saveBusinessContext(form)} />
          )}

          {/* Hosted only: whether G-worker may change the read state of the emails it handles. */}
          {isAuthenticated && client?.allowanceEnforced && source.setMarkAsRead && (
            <SettingsCard title="INBOX">
              <ToggleSwitch
                checked={Boolean(client.markAsRead)}
                onChange={on => source.setMarkAsRead!(on)}
                label="Mark emails as read after G-worker handles them"
                subLabel="Only emails it drafted a reply to or asked you about."
              />
            </SettingsCard>
          )}

          {/* Delete my data: only where the data source can do it (not the demo). */}
          {client && !isDemoMode() && source.deleteMyData && (
            <SettingsCard title="YOUR DATA">
              <div className={styles.disconnectWrapper}>
                {!confirmingDelete ? (
                  <>
                    <button className={styles.disconnectBtn} onClick={() => setConfirmingDelete(true)}>Delete my data</button>
                    <p className={styles.disconnectText}>
                      Permanently removes your activity, draft records, Cabinet files, business context and stored Gmail access, and revokes G-worker's Google access. Your data is kept until you do this.
                      {client.keepsUsageFingerprint && ' We keep a one-way fingerprint of your email address with your usage counts, so the free allowance can\'t restart if you sign up again.'}
                    </p>
                  </>
                ) : (
                  <>
                    <p className={styles.disconnectText}>
                      This can't be undone. Gmail drafts already in your Gmail account stay there. Type DELETE to confirm.
                    </p>
                    <input
                      aria-label="Type DELETE to confirm"
                      value={deleteWord}
                      onChange={(e) => setDeleteWord(e.target.value)}
                      disabled={deleting}
                      autoComplete="off"
                    />
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button className={styles.disconnectBtn} onClick={handleDeleteMyData} disabled={deleting || deleteWord !== 'DELETE'}>
                        {deleting ? 'Deleting…' : 'Delete everything'}
                      </button>
                      <button className={styles.disconnectBtn} onClick={() => { setConfirmingDelete(false); setDeleteWord(''); }} disabled={deleting}>
                        Cancel
                      </button>
                    </div>
                  </>
                )}
              </div>
            </SettingsCard>
          )}
        </div>
            <InternBadgeModal isOpen={showBadgeModal} onConfirm={() => window.location.href = '/api/auth/google'} onClose={() => setShowBadgeModal(false)} />
    </main>
  </div>
);
}


