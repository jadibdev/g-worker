'use client';

import Sidebar from '../../components/Sidebar';
import Cabinet from '../../components/Cabinet';
import StatusDot from '../../components/StatusDot';
import styles from '../../styles/pages/home.module.css'; // Reuse home styles for header
import { useDashboardData } from '../../data/DashboardDataProvider';

export default function CabinetPage() {
  const {
    isLoading,
    updateAvailable,
    client: clientData,
    cabinetItems: populatedCabinet,
    workerActive,
    toggleWorker: handleToggleWorker,
  } = useDashboardData('cabinet');
  const isAuthenticated = !!clientData?.hasRefreshToken;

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

  return (
    <div className={styles.layout}>
      <Sidebar 
        agentActive={isAuthenticated ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated} 
        isWorkerLive={clientData?.isWorkerLive}
        activeTab="cabinet"
      />
      
      <main className={styles.main}>
        <header className={`${styles.header} ${styles.mobileHiddenHeader}`}>
          <h2 className={styles.welcome}>Cabinet</h2>
        </header>

        <Cabinet items={cabinetItems} disabled={!isAuthenticated} />
      </main>
    </div>
  );
}




