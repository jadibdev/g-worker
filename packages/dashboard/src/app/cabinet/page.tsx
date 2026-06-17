'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../../components/Sidebar';
import Cabinet from '../../components/Cabinet';
import StatusDot from '../../components/StatusDot';
import styles from '../../styles/pages/home.module.css'; // Reuse home styles for header
import { getMetadata, updateWorkerStatus } from '../actions';

export default function CabinetPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [workerActive, setWorkerActive] = useState(true);
  const [clientData, setClientData] = useState<any>(null);

  const fetchData = () => {
    getMetadata().then(data => {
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

  const cabinetItems = isAuthenticated ? (clientData.cabinet || []) : [];

  return (
    <div className={styles.layout}>
      <Sidebar 
        agentActive={isAuthenticated ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated} 
        isWorkerLive={clientData?.isWorkerLive}
      />
      
      <main className={styles.main}>
        <header className={styles.header}>
          <h2 className={styles.welcome}>Cabinet</h2>
          <StatusDot 
            status={clientData?.isWorkerLive ? 'active' : 'paused'} 
            label={clientData?.isWorkerLive 
              ? `Your operator is online • Last check-in ${clientData?.lastHeartbeat ? new Date(clientData.lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'just now'}` 
              : 'Your operator is offline'} 
          />
        </header>

        <Cabinet items={cabinetItems} onUpdate={fetchData} disabled={!isAuthenticated} />
      </main>
    </div>
  );
}
