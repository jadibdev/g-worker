'use client';

import { useState } from 'react';
import Sidebar from '../components/Sidebar';
import StatCard from '../components/StatCard';
import ActivityItem, { CategoryType } from '../components/ActivityItem';
import StatusDot from '../components/StatusDot';
import WelcomeCard from '../components/WelcomeCard';
import styles from '../styles/pages/home.module.css';

import GoogleSignInButton from '../components/GoogleSignInButton';

export default function Home() {
  const [workerActive, setWorkerActive] = useState(true);
  
  // Scaffold Data
  const isAuthenticated = false; // Set to true to see the authenticated state
  const isFirstVisit = false; 
  
  const activities = isAuthenticated ? [
    { id: 1, category: 'LEAD' as CategoryType, description: 'Draft created for "Re: Quote Request from ABC Corp"', timestamp: '2 hours ago' },
    { id: 2, category: 'SUPPORT' as CategoryType, description: 'Draft created for "Login issues on production"', timestamp: '5 hours ago' },
    { id: 3, category: 'INQUIRY' as CategoryType, description: 'Draft created for "Question about enterprise pricing"', timestamp: 'Yesterday' }
  ] : [];

  return (
    <div className={styles.layout}>
      <Sidebar agentActive={isAuthenticated ? workerActive : false} onToggleAgent={setWorkerActive} disabled={!isAuthenticated} />
      
      <main className={styles.main}>
        <header className={styles.header}>
          {isAuthenticated ? (
            <>
              <h2 className={styles.welcome}>Welcome back, Sam.</h2>
              <StatusDot 
                status={workerActive ? 'active' : 'paused'} 
                label={workerActive ? 'Your worker is active' : 'Your worker is paused'} 
              />
            </>
          ) : (
            <div className={styles.previewHeader}>
              <h2 className={styles.welcome}>Gmail Worker</h2>
              <p className={styles.subtext}>
                This worker securely scans your inbox, categorizes incoming messages, and drafts professional replies for your review. It only acts on the categories you specify.
              </p>
              <div className={styles.ctaWrapper}>
                 <GoogleSignInButton onClick={() => window.location.href = '/api/auth/google'} />
              </div>
            </div>
          )}
        </header>

        {isAuthenticated && isFirstVisit ? (
          <div className={styles.welcomeCardWrapper}>
            <WelcomeCard />
          </div>
        ) : (
          <section className={styles.statsRow}>
            <StatCard label="EMAILS ANALYZED" number={isAuthenticated ? 23 : 0} period="This week" />
            <StatCard label="DRAFTS CREATED" number={isAuthenticated ? 8 : 0} period="This week" />
            <StatCard label="DRAFTS SENT" number={isAuthenticated ? 5 : 0} period="This week" highlight />
          </section>
        )}

        <section className={styles.feedSection}>
          <h4 className={styles.feedTitle}>Recent Activity</h4>
          <div className={styles.feedList}>
            {activities.length > 0 ? (
              activities.map(act => (
                <ActivityItem 
                  key={act.id} 
                  category={act.category} 
                  description={act.description} 
                  timestamp={act.timestamp} 
                />
              ))
            ) : (
              <p className={styles.emptyFeed}>
                {isAuthenticated 
                  ? "Your worker is watching your inbox. Drafts will appear here as they're created."
                  : "Sign in to hire this worker and start automating your inbox."}
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
