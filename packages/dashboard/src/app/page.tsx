'use client';

import { useState, useEffect } from 'react';
import Sidebar from '../components/Sidebar';
import StatCard from '../components/StatCard';
import ActivityItem, { CategoryType } from '../components/ActivityItem';
import StatusDot from '../components/StatusDot';
import WelcomeCard from '../components/WelcomeCard';
import ScanProgressCard from '../components/ScanProgressCard';
import ContextReviewCard from '../components/ContextReviewCard';
import ContextRequestCard from '../components/ContextRequestCard';
import AccessRequestCard from '../components/AccessRequestCard';
import styles from '../styles/pages/home.module.css';

import GoogleSignInButton from '../components/GoogleSignInButton';
import { getClientData, updateWorkerStatus, saveBusinessContext } from './actions';

export default function Home() {
  const [workerActive, setWorkerActive] = useState(true);
  const [clientData, setClientData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const fetchData = () => {
      getClientData().then(data => {
        setClientData(data);
        if (data) setWorkerActive(data.workerActive ?? true);
        setIsLoading(false);
      });
    };
    
    fetchData();
    const interval = setInterval(fetchData, 5000); // Poll every 5s for real-time feel
    return () => clearInterval(interval);
  }, []);

  const handleToggleWorker = async (active: boolean) => {
    setWorkerActive(active);
    await updateWorkerStatus(active);
  };
  
  // Real Data
  const isAuthenticated = !!clientData && !!clientData.refreshToken;
  const isScanning = isAuthenticated && clientData.scanStatus === 'scanning';
  const needsReview = isAuthenticated && clientData.scanStatus === 'complete' && clientData.businessContext?.source === 'auto-inferred';
  const isFirstVisit = isAuthenticated && (clientData.emailsAnalyzed || 0) === 0; 
  
  const activities = isAuthenticated ? (clientData.activities || []) : [];
  const emailsAnalyzed = isAuthenticated ? (clientData.emailsAnalyzed || 0) : 0;
  const draftsCreated = isAuthenticated ? (clientData.draftsCreated || 0) : 0;

  if (isLoading) return <div className={styles.layout}></div>;

  const handleSaveContext = async (updatedContext: any) => {
    await saveBusinessContext(updatedContext);
  };

  // Access Control
  const accessStatus = clientData?.status;
  const isApproved = accessStatus === 'approved';
  const isPending = accessStatus === 'pending_approval';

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
          {isAuthenticated ? (
            <>
              <h2 className={styles.welcome}>Welcome back, {clientData?.name || 'User'}.</h2>
              <StatusDot 
                status={workerActive ? 'active' : 'paused'} 
                label={workerActive ? `Your worker is active • Last checked ${clientData?.updatedAt ? new Date(clientData.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'recently'}` : 'Your worker is paused'} 
              />
            </>
          ) : (
            <div className={styles.previewHeader}>
              <h2 className={styles.welcome}>Gmail Worker</h2>
              <p className={styles.subtext}>
                This worker securely monitors your inbox, categorizes incoming messages, and drafts professional replies for your review. It will never send an email without your final human approval.
              </p>
              <div className={styles.ctaWrapper}>
                 {isApproved && <p className={styles.approvedBadge}>✓ Access Approved</p>}
                 <GoogleSignInButton 
                    disabled={!isApproved} 
                    onClick={() => {
                      if (isApproved) window.location.href = '/api/auth/google';
                    }} 
                 />
              </div>
            </div>
          )}
        </header>

        {!isAuthenticated && !isApproved && (
          <div className={styles.welcomeCardWrapper}>
            <AccessRequestCard 
              status={accessStatus} 
              onEmailSubmit={async (email) => {
                const { submitAccessRequest } = await import('./actions');
                await submitAccessRequest(email);
              }}
            />
          </div>
        )}

        {isScanning ? (
          <div className={styles.welcomeCardWrapper}>
            <ScanProgressCard progress={clientData.scanProgress || 0} status={clientData.scanStatus} />
          </div>
        ) : needsReview ? (
          <div className={styles.welcomeCardWrapper}>
            <ContextReviewCard 
              businessContext={clientData.businessContext} 
              onSave={handleSaveContext} 
            />
          </div>
        ) : isAuthenticated && isFirstVisit ? (
          <div className={styles.welcomeCardWrapper}>
            <WelcomeCard />
          </div>
        ) : isAuthenticated ? (
          <section className={styles.statsRow}>
            <StatCard label="EMAILS ANALYZED" number={emailsAnalyzed} period="Total" />
            <StatCard label="DRAFTS CREATED" number={draftsCreated} period="Total" />
            <StatCard label="DRAFTS SENT" number={0} period="Total" highlight />
          </section>
        ) : null}

        <section className={styles.feedSection}>
          <h4 className={styles.feedTitle}>Recent Activity</h4>
          <div className={styles.feedList}>
            {activities.length > 0 ? (
              activities.map(act => (
                act.type === 'context_needed' ? (
                  <ContextRequestCard key={act.id} activity={act} />
                ) : (
                  <ActivityItem 
                    key={act.id} 
                    id={act.id}
                    category={act.category} 
                    description={act.description} 
                    timestamp={act.timestamp} 
                  />
                )
              ))
            ) : (
              <p className={styles.emptyFeed}>
                {!isAuthenticated 
                  ? "Sign in to hire this worker and start automating your inbox."
                  : emailsAnalyzed > 0
                    ? "Your worker checked your inbox recently but found nothing actionable yet. Drafts will appear here as soon as they are created."
                    : "Your worker is scanning your inbox. Drafts will appear here as they are created."}
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
