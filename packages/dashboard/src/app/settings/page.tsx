'use client';

import { useState } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import PillSelector from '../../components/PillSelector';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import styles from '../../styles/pages/settings.module.css';

export default function Settings() {
  const isAuthenticated = false; // Mock state

  const [workerActive, setWorkerActive] = useState(true);
  const [tone, setTone] = useState('Professional & Warm');
  
  const [categories, setCategories] = useState({
    lead: true,
    support: true,
    newsletter: false,
    internal: false,
    spam: false
  });

  const handleDisconnect = () => {
    if (confirm("Are you sure? This will remove our access to your Gmail. Your existing emails and drafts won't be affected.")) {
      // Disconnect Logic
    }
  };

  return (
    <div className={styles.layout}>
      <Sidebar agentActive={isAuthenticated ? workerActive : false} onToggleAgent={setWorkerActive} disabled={!isAuthenticated} />
      
      <main className={styles.main}>
        <h2 className={styles.pageTitle}>Settings</h2>

        <div className={styles.cardStack}>
          {/* Card 1: Connection */}
          <SettingsCard title="CONNECTION">
            {isAuthenticated ? (
              <>
                <div className={styles.connectionRow}>
                  <StatusDot status="active" label="Gmail connected" />
                  <span className={styles.email}>owner@example.com</span>
                </div>
                <div className={styles.disconnectWrapper}>
                  <button className={styles.disconnectBtn} onClick={handleDisconnect}>Disconnect</button>
                  <p className={styles.disconnectText}>
                    Disconnecting removes our access to your Gmail. Your emails and existing drafts are not affected.
                  </p>
                </div>
              </>
            ) : (
              <div className={styles.connectionRow}>
                <StatusDot status="paused" label="Not connected" />
                <span className={styles.email}>Sign in to connect your Gmail</span>
              </div>
            )}
          </SettingsCard>

          {/* Card 2: Reply Tone */}
          <SettingsCard title="REPLY TONE">
            <PillSelector 
              options={['Professional & Warm', 'Direct & Brief', 'Friendly & Casual']}
              selected={tone}
              onChange={setTone}
            />
          </SettingsCard>

          {/* Card 3: Email Categories */}
          <SettingsCard 
            title="EMAIL CATEGORIES" 
            subText="Choose which types of emails your worker should draft replies for."
          >
            <div className={styles.toggleList}>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Lead Inquiries" 
                  checked={categories.lead} 
                  onChange={(c) => setCategories({...categories, lead: c})} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Support Requests" 
                  checked={categories.support} 
                  onChange={(c) => setCategories({...categories, support: c})} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Newsletters" 
                  checked={categories.newsletter} 
                  onChange={(c) => setCategories({...categories, newsletter: c})} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Internal" 
                  checked={categories.internal} 
                  onChange={(c) => setCategories({...categories, internal: c})} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Spam" 
                  checked={categories.spam} 
                  onChange={() => {}} 
                  disabled 
                  subLabel="The worker never replies to spam."
                />
              </div>
            </div>
          </SettingsCard>
        </div>
      </main>
    </div>
  );
}
