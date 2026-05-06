'use client';

import { useState } from 'react';
import Sidebar from '../components/Sidebar';
import StatCard from '../components/StatCard';
import ActivityItem, { CategoryType } from '../components/ActivityItem';
import StatusDot from '../components/StatusDot';
import WelcomeCard from '../components/WelcomeCard';
import styles from '../styles/pages/home.module.css';

export default function Home() {
  const [agentActive, setAgentActive] = useState(true);
  
  // Scaffold Data
  const isFirstVisit = false; 
  
  const activities = [
    { id: 1, category: 'LEAD' as CategoryType, description: 'Draft created for "Re: Quote Request from ABC Corp"', timestamp: '2 hours ago' },
    { id: 2, category: 'SUPPORT' as CategoryType, description: 'Draft created for "Login issues on production"', timestamp: '5 hours ago' },
    { id: 3, category: 'INQUIRY' as CategoryType, description: 'Draft created for "Question about enterprise pricing"', timestamp: 'Yesterday' }
  ];

  return (
    <div className={styles.layout}>
      <Sidebar agentActive={agentActive} onToggleAgent={setAgentActive} />
      
      <main className={styles.main}>
        <header className={styles.header}>
          <h2 className={styles.welcome}>Welcome back, Sam.</h2>
          <StatusDot 
            status={agentActive ? 'active' : 'paused'} 
            label={agentActive ? 'Your agent is active' : 'Your agent is paused'} 
          />
        </header>

        {isFirstVisit ? (
          <div className={styles.welcomeCardWrapper}>
            <WelcomeCard />
          </div>
        ) : (
          <section className={styles.statsRow}>
            <StatCard label="EMAILS ANALYZED" number={23} period="This week" />
            <StatCard label="DRAFTS CREATED" number={8} period="This week" />
            <StatCard label="DRAFTS SENT" number={5} period="This week" highlight />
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
                Your agent is watching your inbox. Drafts will appear here as they're created.
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
