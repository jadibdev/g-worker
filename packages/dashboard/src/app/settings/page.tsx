'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import SettingsCard from '../../components/SettingsCard';
import PillSelector from '../../components/PillSelector';
import ToggleSwitch from '../../components/ToggleSwitch';
import StatusDot from '../../components/StatusDot';
import styles from '../../styles/pages/settings.module.css';
import { getClientData, updateWorkerStatus, updateTone, updateCategories, disconnectClient } from '../actions';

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

  const [email, setEmail] = useState('');

  useEffect(() => {
    const fetchData = () => {
      getClientData().then(data => {
        if (data) {
          setIsAuthenticated(true);
          setWorkerActive(data.workerActive ?? true);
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

  const handleDisconnect = async () => {
    if (confirm("Are you sure? This will remove worker access to your Gmail. Your existing emails and drafts won't be affected.")) {
      await disconnectClient();
      window.location.href = '/';
    }
  };

  if (isLoading) return <div className={styles.layout}></div>;

  return (
    <div className={styles.layout}>
      <Sidebar agentActive={isAuthenticated ? workerActive : false} onToggleAgent={handleToggleWorker} disabled={!isAuthenticated} />
      
      <main className={styles.main}>
        <h2 className={styles.pageTitle}>Settings</h2>

        <div className={styles.cardStack}>
          {/* Card 1: Connection */}
          <SettingsCard title="CONNECTION">
            {isAuthenticated ? (
              <>
                <div className={styles.connectionRow}>
                  <StatusDot status="active" label="Gmail connected" />
                  <span className={styles.email}>{email}</span>
                </div>
                <div className={styles.disconnectWrapper}>
                  <button className={styles.disconnectBtn} onClick={handleDisconnect}>Disconnect</button>
                  <p className={styles.disconnectText}>
                    Disconnecting removes worker access to your Gmail. Your emails and existing drafts are not affected.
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
              onChange={handleToneChange}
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
                  onChange={(c) => handleCategoryChange('lead', c)} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Support Requests" 
                  checked={categories.support} 
                  onChange={(c) => handleCategoryChange('support', c)} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="General Inquiries" 
                  checked={categories.inquiry} 
                  onChange={(c) => handleCategoryChange('inquiry', c)} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Newsletters" 
                  checked={categories.newsletter} 
                  onChange={(c) => handleCategoryChange('newsletter', c)} 
                />
              </div>
              <div className={styles.toggleRow}>
                <ToggleSwitch 
                  label="Internal" 
                  checked={categories.internal} 
                  onChange={(c) => handleCategoryChange('internal', c)} 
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
