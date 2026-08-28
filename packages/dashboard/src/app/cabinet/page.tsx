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
  const [workerActive, setWorkerActive] = useState(true);
  const [clientData, setClientData] = useState<any>(null);
  const [populatedCabinet, setPopulatedCabinet] = useState<any[]>([]);

  const fetchData = () => {
    Promise.all([getMetadata(), getCabinetItems()]).then(([data, items]) => {
      setPopulatedCabinet(items || []);
      setClientData(data);
      if (data && data.refreshToken) {
        setIsAuthenticated(true);
        setWorkerActive(data.workerActive ?? true);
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
    setWorkerActive(active);
    await updateWorkerStatus(active);
  };

  if (isLoading) return <div className={styles.layout}></div>;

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
        <header className={styles.header}>
          <h2 className={styles.welcome}>Cabinet</h2>
          <StatusDot 
            status={clientData?.isWorkerLive ? 'active' : 'paused'} 
            label={clientData?.isWorkerLive 
              ? `Gmail Worker is online • Last check-in ${clientData?.lastHeartbeat ? new Date(clientData.lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'just now'}` 
              : 'Gmail Worker is offline'} 
          />
        </header>

        <Cabinet items={cabinetItems} onUpdate={fetchData} disabled={!isAuthenticated} />
      </main>
    </div>
  );
}

