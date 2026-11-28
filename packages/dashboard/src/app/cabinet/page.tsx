'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import Cabinet from '../../components/Cabinet';
import StatusDot from '../../components/StatusDot';
import styles from '../../styles/pages/home.module.css'; // Reuse home styles for header
import { getMetadata, updateWorkerStatus } from '../actions';
import { getCabinetItems } from '../cabinetActions';

export default function CabinetPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [workerActive, setWorkerActive] = useState(true);
  const [clientData, setClientData] = useState<any>(null);
  const [populatedCabinet, setPopulatedCabinet] = useState<any[]>([]);

  const fetchData = () => {
    Promise.all([getMetadata(), getCabinetItems()]).then(([data, items]) => {
      setPopulatedCabinet(items || []);
      setClientData(data);
      if (data && data.hasRefreshToken) {
        setIsAuthenticated(true);
        setWorkerActive(data.workerActive ?? true);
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

  useEffect(() => {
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

  if (isLoading) return (
      <div className={styles.layout}>
      {updateAvailable && (
        <div className={styles.updateBanner} style={{ position: 'fixed', top: 0, left: 0, right: 0, backgroundColor: 'var(--color-primary-accent)', color: 'white', padding: '12px', textAlign: 'center', zIndex: 10000, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px' }}>
          <span>A new version of Plaintext Ops is available.</span>
          <button onClick={() => window.location.reload()} style={{ padding: '6px 12px', cursor: 'pointer', backgroundColor: 'white', color: 'var(--color-primary-accent)', border: 'none', borderRadius: '6px', fontWeight: 'bold' }}>Refresh Now</button>
        </div>
      )}
        <Sidebar agentActive={false} onToggleAgent={async () => {}} disabled={true} activeTab="cabinet" />
        <main className={styles.main} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ opacity: 0.5, fontFamily: 'var(--font-mono)', fontSize: '14px', color: 'var(--color-support-copy)' }}>Loading...</div>
        </main>
      </div>
    );

  const cabinetItems = isAuthenticated ? populatedCabinet : [];

  const draftsCreated = clientData?.draftsCreated || 0;
  const trialStartedAt = clientData?.trialStartedAt ? new Date(clientData.trialStartedAt).getTime() : 0;
  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;
  const isTrialExpired = draftsCreated >= 50 || daysPassed > 14;

  return (
    <div className={styles.layout}>
      <Sidebar 
        agentActive={isAuthenticated && !isTrialExpired ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated || isTrialExpired} 
        isWorkerLive={clientData?.isWorkerLive}
        activeTab="cabinet"
      />
      
      <main className={styles.main}>
        <header className={`${styles.header} ${styles.mobileHiddenHeader}`}>
          <h2 className={styles.welcome}>Cabinet</h2>
        </header>

        <Cabinet items={cabinetItems} onUpdate={fetchData} disabled={!isAuthenticated} />
      </main>
    </div>
  );
}




