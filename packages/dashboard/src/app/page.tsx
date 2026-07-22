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

import styles from '../styles/pages/home.module.css';
import Cabinet from '../components/Cabinet';
import { uploadToCabinet } from './cabinetActions';

import GoogleSignInButton from '../components/GoogleSignInButton';
import InternBadgeModal from '../components/InternBadgeModal';
import { getClientData, updateWorkerStatus, saveBusinessContext } from './actions';

export default function Home() {
  const [workerActive, setWorkerActive] = useState(true);
  const [clientData, setClientData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showBadgeModal, setShowBadgeModal] = useState(false);
  const [waitlistStatus, setWaitlistStatus] = useState<'idle' | 'submitting' | 'success'>('idle');

  const handleWaitlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaitlistStatus('submitting');
    
    const form = e.target as HTMLFormElement;
    const formData = new FormData(form);

    try {
      await fetch('https://formspree.io/f/xlgqlnqb', {
        method: 'POST',
        headers: {
          'Accept': 'application/json'
        },
        body: formData
      });
      setWaitlistStatus('success');
    } catch (err) {
      console.error('Form submission error:', err);
      setWaitlistStatus('idle');
    }
  };

  const fetchData = () => {
    getClientData().then(data => {
      setClientData(data);
      if (data) setWorkerActive(data.workerActive ?? true);
      setIsLoading(false);
    }).catch(err => {
      console.error("Failed to fetch client data", err);
      setIsLoading(false);
    });
  };

  useEffect(() => {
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
  const isFirstVisit = isAuthenticated && !clientData.scanStatus && !clientData.businessContext; 
  
  const activities = isAuthenticated ? (clientData.activities || []) : [];
  const emailsAnalyzed = isAuthenticated ? (clientData.emailsAnalyzed || 0) : 0;
  const draftsCreated = isAuthenticated ? (clientData.draftsCreated || 0) : 0;
  const draftsSent = isAuthenticated ? (clientData.draftsSent || 0) : 0;
  const cabinetItems = isAuthenticated ? (clientData.cabinet || []) : [];

  const trialStartedAt = isAuthenticated ? (clientData.trialStartedAt ? new Date(clientData.trialStartedAt).getTime() : 0) : 0;
  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;
  const isExpiredByDrafts = draftsCreated >= 50;
  const isExpiredByDays = daysPassed > 14;
  const isTrialExpired = isAuthenticated && (isExpiredByDrafts || isExpiredByDays);

  if (isLoading) return <div className={styles.layout}></div>;

  const handleSaveContext = async (updatedContext: any) => {
    await saveBusinessContext(updatedContext);
  };

  // Access Control
  const accessStatus = clientData?.status;
  // Always allow sign-in attempts from the landing page. Approval is checked post-authentication if needed.
  const isApproved = !isAuthenticated ? true : (accessStatus === 'approved');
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
              <h2 className={styles.welcome}>
                {`Welcome back, ${clientData?.name || 'jadibdev'}.`}
              </h2>
              <StatusDot 
                status={clientData?.isWorkerLive ? 'active' : 'paused'} 
                label={clientData?.isWorkerLive 
                  ? `Gmail Operator is online • Last check-in ${clientData?.lastHeartbeat ? new Date(clientData.lastHeartbeat).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'just now'}` 
                  : 'Gmail Operator is offline'} 
              />
            </>
          ) : (
            <div className={styles.previewHeader}>
              <h2 className={styles.welcome}>Hire Workers for Google Workspace.</h2>
              <span className={styles.workerLabel}>Gmail Operator</span>
              <p className={styles.subtext}>
                Your business already runs on Google Workspace.<br />
                Now it can employ workers.
              </p>
              <p className={styles.subtext} style={{ fontWeight: '600', color: 'var(--color-text-primary)' }}>
                Start with Email. Expand into Reporting, Documents, Meetings, and Scheduling as your business grows.
              </p>
              <div className={styles.ctaWrapper}>
                  <GoogleSignInButton 
                     disabled={!isApproved} 
                     onClick={() => {
                       if (isApproved) setShowBadgeModal(true);
                     }} 
                  />
                  <div className={styles.waitlistSection}>
                    <div className={styles.waitlistDivider}>
                      <span>New Here? Request Access</span>
                    </div>
                    {waitlistStatus === 'success' ? (
                      <div className={styles.waitlistSuccess}>
                        <span>✓ Request received. Once you get an approval email, return here and click 'Sign in with Google' to connect your Operator.</span>
                      </div>
                    ) : (
                      <form className={styles.waitlistForm} onSubmit={handleWaitlistSubmit}>
                        <input 
                          type="email" 
                          name="email"
                          placeholder="Enter your email" 
                          required 
                          className={styles.waitlistInput}
                          disabled={waitlistStatus === 'submitting'}
                        />
                        <button 
                          type="submit" 
                          className={styles.waitlistButton}
                          disabled={waitlistStatus === 'submitting'}
                        >
                          {waitlistStatus === 'submitting' ? 'Requesting...' : 'Request Access'}
                        </button>
                      </form>
                    )}
                  </div>
              </div>
            </div>
          )}
        </header>

        <>

          {isTrialExpired ? (
            <div className={styles.welcomeCardWrapper}>
              <div style={{ backgroundColor: '#fff', border: '1px solid #eab308', padding: '32px', borderRadius: '12px', textAlign: 'center', marginBottom: '32px', boxShadow: '0 4px 12px rgba(234, 179, 8, 0.1)' }}>
                <h3 style={{ color: '#ca8a04', fontSize: '24px', fontWeight: 'bold', marginBottom: '16px' }}>Promoted to Full-Time!</h3>
                <p style={{ color: '#333', fontSize: '16px', lineHeight: '1.6', maxWidth: '600px', margin: '0 auto' }}>
                  The probation period is complete. Your Gmail Operator has successfully learned your business across {isExpiredByDrafts ? 'its first 50 emails' : 'its 14-day probation period'} and is now ready to become a full-time employee.
                  <br /><br />
                  Please review your subscription to finalize its employment status.
                </p>
              </div>
            </div>
          ) : isScanning ? (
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
              <WelcomeCard isWorkerLive={clientData?.isWorkerLive} />
            </div>
          ) : isAuthenticated ? (
            <section className={styles.statsRow}>
              <StatCard label="EMAILS ANALYZED" number={emailsAnalyzed} period="Total" />
              <StatCard label="DRAFTS CREATED" number={draftsCreated} period="Total" />
              <StatCard label="DRAFTS SENT" number={draftsSent} period="Total" highlight />
            </section>
          ) : null}

          <section className={styles.feedSection}>
            <h4 className={styles.feedTitle}>Recent Activity</h4>
            <div className={styles.feedList}>
              {activities.length > 0 ? (
                activities.map((act: any) => (
                  act.type === 'context_needed' ? (
                    <ContextRequestCard key={act.id} activity={act} cabinetItems={cabinetItems} />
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
                    ? "Request access above to hire this worker as an intern for 50 emails or 14 days, whichever comes first, at $0 and evaluate if they are a good fit for your business."
                    : emailsAnalyzed > 0
                      ? "Your intern checked your inbox recently but found nothing actionable yet. Drafts will appear here as soon as they are created."
                      : "Drafts will appear here as they are created."}
                </p>
              )}
            </div>
          </section>
        </>
      </main>

      <InternBadgeModal 
        isOpen={showBadgeModal}
        onConfirm={() => {
          window.location.href = '/api/auth/google';
        }}
        onClose={() => setShowBadgeModal(false)}
      />
    </div>
  );
}
