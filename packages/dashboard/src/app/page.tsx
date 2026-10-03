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
import EmailThreadCard from '../components/EmailThreadCard';
import styles from '../styles/pages/home.module.css';
import Cabinet from '../components/Cabinet';
import { uploadToCabinet } from './cabinetActions';

import GoogleSignInButton from '../components/GoogleSignInButton';
import InternBadgeModal from '../components/InternBadgeModal';
import { getClientData, updateWorkerStatus, saveBusinessContext } from './actions';
import { getCabinetItems } from './cabinetActions';

export default function Home() {
  const [workerActive, setWorkerActive] = useState(true);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [clientData, setClientData] = useState<any>(null);
  const [populatedCabinet, setPopulatedCabinet] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showBadgeModal, setShowBadgeModal] = useState(false);
  const [waitlistStatus, setWaitlistStatus] = useState<'idle' | 'submitting' | 'success'>('idle');
  const [activeTab, setActiveTab] = useState<'needs_attention' | 'drafts_ready' | 'completed'>('needs_attention');

  const handleWaitlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaitlistStatus('submitting');
    
    const form = e.target as HTMLFormElement;
    const formData = new FormData(form);

    try {
      await fetch('https://formspree.io/f/moqrpdyp', {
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
    Promise.all([getClientData(), getCabinetItems()]).then(([data, items]) => {
      setPopulatedCabinet(items || []);
      if (data && data._dbError) {
        setIsLoading(false);
        return;
      }
      setClientData(data);
      if (data) setWorkerActive(data.workerActive ?? true);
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
    const interval = setInterval(() => {
      if (!document.hidden) {
        fetchData();
      }
    }, 5000); // Poll every 5s for real-time feel only when tab is visible

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        fetchData();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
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
  
  // Real Data
  const isAuthenticated = !!clientData && !!clientData.refreshToken;
  const isScanning = isAuthenticated && clientData.scanStatus === 'scanning';
  const needsReview = false; // Bypassed for testing
  const isFirstVisit = isAuthenticated && !clientData.scanStatus && !clientData.businessContext; 
  
  const activities = isAuthenticated ? (clientData.activities || []) : [];
  const emailsAnalyzed = isAuthenticated ? (clientData.emailsAnalyzed || 0) : 0;
  const draftsCreated = isAuthenticated ? (clientData.draftsCreated || 0) : 0;
  const draftsSent = isAuthenticated ? (clientData.draftsSent || 0) : 0;
  const cabinetItems = isAuthenticated ? populatedCabinet : [];

  const trialStartedAt = isAuthenticated ? (clientData.trialStartedAt ? new Date(clientData.trialStartedAt).getTime() : 0) : 0;
  const daysPassed = trialStartedAt ? (Date.now() - trialStartedAt) / (1000 * 60 * 60 * 24) : 0;
  const accessStatus = clientData?.status;
  const isExpiredByDrafts = draftsCreated >= 50;
  const isExpiredByDays = daysPassed > 14;
  const isHired = accessStatus === 'hired';
  const isTrialExpired = isAuthenticated && !isHired && (isExpiredByDrafts || isExpiredByDays);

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

  const handleSaveContext = async (updatedContext: any) => {
    await saveBusinessContext(updatedContext);
  };

  // Access Control
  // Always allow sign-in attempts from the landing page. Approval is checked post-authentication if needed.
  const isApproved = !isAuthenticated ? true : (accessStatus === 'approved');
  const isPending = accessStatus === 'pending_approval';

  return (
    <div className={styles.layout}>
      {updateAvailable && (
        <div className={styles.updateBanner} style={{ position: 'fixed', top: 0, left: 0, right: 0, backgroundColor: 'var(--color-primary-accent)', color: 'white', padding: '12px', textAlign: 'center', zIndex: 10000, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '16px' }}>
          <span>A new version of Plaintext Ops is available.</span>
          <button onClick={() => window.location.reload()} style={{ padding: '6px 12px', cursor: 'pointer', backgroundColor: 'white', color: 'var(--color-primary-accent)', border: 'none', borderRadius: '6px', fontWeight: 'bold' }}>Refresh Now</button>
        </div>
      )}
      <Sidebar 
        agentActive={isAuthenticated && !isTrialExpired ? workerActive : false} 
        onToggleAgent={handleToggleWorker} 
        disabled={!isAuthenticated || isTrialExpired} 
        isWorkerLive={clientData?.isWorkerLive}
      />
      
      <main className={styles.main}>
        <header className={styles.header}>
            {isAuthenticated ? null : (
            <div className={styles.previewHeader}>
              <h2 className={styles.welcome}>Try G-worker.</h2>
              <p className={styles.subtext}>
                If you are already a user, sign in to manage G-worker. If you are new, request access below.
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
                        <span>Ã¢Å“â€œ Request received. Once you get an approval email, return here and click Sign in with Google to connect to G-worker.</span>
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
              <WelcomeCard isWorkerLive={clientData?.isWorkerLive} />
            </div>
          ) : isAuthenticated ? (
            <>
              {isTrialExpired && (
                <div className={styles.subtleAlert}>
                  <span className={styles.subtleAlertText}>
                    <strong>Ready for Full-Time.</strong> Your G-Worker has successfully completed probation. 
                    <a href="/settings" className={styles.subtleAlertLink}>Review deployment settings Ã¢â€ â€™</a>
                  </span>
                </div>
              )}
            </>
          ) : null}

          {isAuthenticated && (
            <section className={styles.feedSection}>
              <h4 className={styles.feedTitle}>G-worker Activity</h4>
              <div style={{ display: 'flex', gap: '16px', borderBottom: '1px solid #e2e8f0', marginBottom: '16px' }}>
                {(['needs_attention', 'drafts_ready', 'completed'] as const).map(tab => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    style={{
                      padding: '8px 12px',
                      background: 'none',
                      border: 'none',
                      borderBottom: activeTab === tab ? '2px solid #0f172a' : '2px solid transparent',
                      color: activeTab === tab ? '#0f172a' : '#64748b',
                      fontWeight: activeTab === tab ? 600 : 400,
                      cursor: 'pointer',
                      textTransform: 'capitalize'
                    }}
                  >
                    {tab.replace('_', ' ')}
                  </button>
                ))}
              </div>
              <div className={styles.feedList}>
              {(() => {
                const threadGroups = new Map<string, any[]>();
                const independentActivities: any[] = [];
                for (const act of activities) {
                  if (act.threadId) {
                    if (!threadGroups.has(act.threadId)) {
                      threadGroups.set(act.threadId, []);
                    }
                    threadGroups.get(act.threadId)!.push(act);
                  } else {
                    independentActivities.push(act);
                  }
                }
                const getBucket = (act: any) => {
                  if (act.type === 'context_needed' || act.missingContext) return 'needs_attention';
                  if (act.isSent || act.category === 'SUCCESS') return 'completed';
                  if (act.draftBody || act.status === 'amber') return 'drafts_ready';
                  return 'completed';
                };

                const threadList = Array.from(threadGroups.values()).filter(threadActivities => {
                  const hasNeedsAttention = threadActivities.some(a => getBucket(a) === 'needs_attention');
                  if (hasNeedsAttention) return activeTab === 'needs_attention';
                  
                  const hasDraftsReady = threadActivities.some(a => getBucket(a) === 'drafts_ready');
                  if (hasDraftsReady) return activeTab === 'drafts_ready';
                  
                  return activeTab === 'completed';
                });

                const filteredIndependent = independentActivities.filter(act => getBucket(act) === activeTab);

                if (threadList.length === 0 && filteredIndependent.length === 0) {
                  let emptyMessage = '';
                  if (!isAuthenticated) {
                    emptyMessage = 'Request access above to hire this worker as an intern for 50 emails or 14 days, whichever comes first, at  and evaluate if they are a good fit for your business.';
                  } else if (activeTab === 'completed') {
                    emptyMessage = 'You have no completed activities yet. Successfully sent emails and approved drafts will appear here.';
                  } else if (activeTab === 'needs_attention') {
                    emptyMessage = 'You are all caught up! There are no items needing your attention right now.';
                  } else {
                    emptyMessage = emailsAnalyzed > 0
                      ? 'Your intern checked your inbox recently but found nothing actionable yet. Drafts will appear here as soon as they are created.'
                      : 'Drafts will appear here as they are created.';
                  }
                  return (
                    <p className={styles.emptyFeed}>
                      {emptyMessage}
                    </p>
                  );
                }

                return (
                  <>
                    {threadList.map((threadActivities) => (
                      <EmailThreadCard key={threadActivities[0].threadId || threadActivities[0].id} activities={threadActivities} cabinetItems={cabinetItems} />
                    ))}
                    {filteredIndependent.map((act: any) => (
                      act.type === 'context_needed' ? (
                        <ContextRequestCard key={act.id} activity={act} cabinetItems={cabinetItems} />
                      ) : (
                        <ActivityItem 
                          key={act.id} 
                          id={act.id}
                          category={act.category} 
                          description={act.description} 
                          timestamp={act.timestamp} 
                          body={act.body}
                          draftBody={act.draftBody}
                          subject={act.subject}
                        />
                      )
                    ))}
                  </>
                );
              })()}
              </div>
            </section>
          )}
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








