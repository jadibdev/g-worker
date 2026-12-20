'use client';

import { useState } from 'react';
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
import firstVisitStyles from '../styles/components/first-visit.module.css';
import Cabinet from '../components/Cabinet';
import MockGmailPane from '../components/MockGmailPane';
import { isDemoMode } from '../lib/demoMode';

import GoogleSignInButton from '../components/GoogleSignInButton';
import InternBadgeModal from '../components/InternBadgeModal';
import ScanButton from '../components/ScanButton';
import FirstVisitIntro from './FirstVisitIntro';
import MarkReadOffer from '../components/MarkReadOffer';
import { firstVisitStage } from '../lib/firstVisit';
import { emailsLeftOf } from '../lib/allowance';
import { shouldOfferMarkRead } from '../lib/markRead';
import { useDashboardData } from '../data/DashboardDataProvider';
import type { BusinessContext, DashboardActivity } from '../data/types';
import type { DraftEdit } from '../lib/threadDraft';

export default function Home() {
  const {
    isLoading,
    updateAvailable,
    client: clientData,
    cabinetItems: populatedCabinet,
    workerActive,
    source,
    toggleWorker: handleToggleWorker,
  } = useDashboardData('home');
  const [scanRunning, setScanRunning] = useState(false);
  const [showBadgeModal, setShowBadgeModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'needs_attention' | 'drafts_ready' | 'completed'>('needs_attention');

  // Unsent draft edits by thread. Kept here because new data can move a thread
  // to another tab, which unmounts its card.
  const [draftEdits, setDraftEdits] = useState<Record<string, DraftEdit | undefined>>({});

  // Real Data
  const isAuthenticated = !!clientData?.hasRefreshToken;
  const isScanning = isAuthenticated && clientData.scanStatus === 'scanning';
  // No worker (hosted): the first Scan & draft call does the onboarding scan.
  const onboardsOnScan = isAuthenticated && !clientData.businessContext && (clientData.scanStatus === 'pending' || clientData.scanStatus === 'failed');
  const firstVisit = firstVisitStage(clientData, scanRunning);
  const needsReview = false; // Bypassed for testing
  const isFirstVisit = isAuthenticated && !clientData.scanStatus && !clientData.businessContext; 
  
  const activities = isAuthenticated ? (clientData.activities || []) : [];
  const emailsAnalyzed = isAuthenticated ? (clientData.emailsAnalyzed || 0) : 0;
  const draftsCreated = isAuthenticated ? (clientData.draftsCreated || 0) : 0;
  const draftsSent = isAuthenticated ? (clientData.draftsSent || 0) : 0;
  const emailsLeft = isAuthenticated ? emailsLeftOf(clientData) : null;
  const cabinetItems = isAuthenticated ? populatedCabinet : [];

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

  const handleSaveContext = async (updatedContext: BusinessContext) => {
    await source.saveBusinessContext(updatedContext);
  };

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
        isWorkerLive={clientData?.isWorkerLive}
      />
      
      <main className={styles.main}>
        <header className={styles.header}>
            {isAuthenticated ? null : (
            <div className={styles.previewHeader}>
              <h2 className={styles.welcome}>Try G-worker.</h2>
              <p className={styles.subtext}>
                Sign in with your Google account to connect Gmail.
              </p>
              <div className={styles.ctaWrapper}>
                  <GoogleSignInButton onClick={() => setShowBadgeModal(true)} />
              </div>
            </div>
          )}
        </header>

        <>

          {firstVisit ? null : isScanning ? (
            <div className={styles.welcomeCardWrapper}>
              <ScanProgressCard progress={clientData.scanProgress || 0} status={clientData.scanStatus ?? ''} />
            </div>
          ) : needsReview ? (
            <div className={styles.welcomeCardWrapper}>
              <ContextReviewCard 
                businessContext={clientData?.businessContext} 
                onSave={handleSaveContext} 
              />
            </div>
          ) : isAuthenticated && isFirstVisit ? (
            <div className={styles.welcomeCardWrapper}>
              <WelcomeCard isWorkerLive={clientData?.isWorkerLive} />
            </div>
          ) : null}

          {isAuthenticated && (
            <section className={firstVisit ? firstVisitStyles.screen : styles.feedSection}>
              {firstVisit ? (
                <FirstVisitIntro stage={firstVisit} progress={clientData.scanProgress || 0} />
              ) : (
                <h4 className={styles.feedTitle}>G-worker Activity</h4>
              )}
              {/* One button for both screens: it runs the scan, so it must stay mounted when the screen changes. */}
              <ScanButton limitReached={emailsLeft === 0} onboarding={onboardsOnScan || firstVisit === 'learning'} onRunningChange={setScanRunning} />
              {!firstVisit && <>
              {source.setMarkAsRead && shouldOfferMarkRead(clientData) && <MarkReadOffer onAnswer={on => source.setMarkAsRead!(on)} />}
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
                const threadGroups = new Map<string, DashboardActivity[]>();
                const independentActivities: DashboardActivity[] = [];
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
                const getBucket = (act: DashboardActivity) => {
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
                  if (activeTab === 'completed') {
                    emptyMessage = 'You have no completed activities yet. Successfully sent emails and approved drafts will appear here.';
                  } else if (activeTab === 'needs_attention') {
                    emptyMessage = 'No questions for you right now. When G-worker needs something from you, it appears here.';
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
                    {threadList.map((threadActivities) => {
                      const threadId = threadActivities[0].threadId!;
                      return (
                        <EmailThreadCard
                          key={threadId}
                          activities={threadActivities}
                          cabinetItems={cabinetItems}
                          draftEdit={draftEdits[threadId]}
                          onDraftEdit={edit => setDraftEdits(prev => ({ ...prev, [threadId]: edit }))}
                        />
                      );
                    })}
                    {filteredIndependent.map((act) => (
                      act.type === 'context_needed' ? (
                        <ContextRequestCard key={act.id} activity={act} cabinetItems={cabinetItems} />
                      ) : (
                        <ActivityItem 
                          key={act.id} 
                          id={act.id}
                          category={(act.category ?? 'UNKNOWN') as CategoryType} 
                          description={act.description ?? ''} 
                          timestamp={act.timestamp} 
                          body={act.body}
                          draftBody={act.draftBody}
                          subject={act.subject}
                          trace={act.trace}
                        />
                      )
                    ))}
                  </>
                );
              })()}
              </div>
              </>}
            </section>
          )}

          {isAuthenticated && isDemoMode() && <MockGmailPane activities={activities} />}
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








