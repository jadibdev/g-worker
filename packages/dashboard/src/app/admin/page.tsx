'use client';

import { useState, useEffect } from 'react';
import { getPendingRequests, approveClient, verifyAdminPassword, isAdminAuthenticated } from '../actions';
import styles from '../../styles/pages/admin.module.css';

export default function AdminPage() {
  const [password, setPassword] = useState('');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [requests, setRequests] = useState<any[]>([]);
  const [tuningRules, setTuningRules] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState<Record<string, boolean>>({});

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const isValid = await verifyAdminPassword(password);
    if (isValid) {
      setIsAuthenticated(true);
    } else {
      alert('Invalid password');
    }
  };

  useEffect(() => {
    if (isAuthenticated) {
      getPendingRequests().then(setRequests);
    } else {
      isAdminAuthenticated().then(valid => {
        if (valid) setIsAuthenticated(true);
      });
    }
  }, [isAuthenticated]);

  const handleApprove = async (userId: string) => {
    setIsSubmitting(prev => ({ ...prev, [userId]: true }));
    try {
      const rules = (tuningRules[userId] || '').split('\n').filter(r => r.trim());
      await approveClient(userId, rules);
      setRequests(prev => prev.filter(r => r.id !== userId));
    } catch (err) {
      console.error("Approval failed:", err);
    } finally {
      setIsSubmitting(prev => ({ ...prev, [userId]: false }));
    }
  };

  if (!isAuthenticated) {
    return (
      <div className={styles.loginOverlay}>
        <form className={styles.loginBox} onSubmit={handleLogin}>
          <h2 className={styles.title}>Admin Access</h2>
          <input 
            type="password" 
            placeholder="Enter password" 
            className={styles.input}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="submit" className={styles.btn}>Unlock Dashboard</button>
        </form>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>Concierge Dashboard</h1>
        <p className={styles.subtitle}>Review access requests and hand-tune agents before approval.</p>
      </header>

      <div className={styles.list}>
        {requests.length === 0 ? (
          <p className={styles.empty}>No pending requests.</p>
        ) : (
          requests.map(req => (
            <div key={req.id} className={styles.card}>
              <div className={styles.cardHeader}>
                <div>
                  <span className={styles.email}>{req.emailRequest}</span>
                  <span className={styles.userId}>{req.id}</span>
                </div>
                <div className={styles.badge}>PENDING APPROVAL</div>
              </div>

              {req.businessContext && (
                <div className={styles.researchBox}>
                  <h4 className={styles.boxTitle}>🤖 AI RESEARCH (LEAD ENRICHMENT)</h4>
                  <p className={styles.researchText}>
                    <strong>Business:</strong> {req.businessContext.businessName}<br/>
                    <strong>Industry:</strong> {req.businessContext.industry}<br/>
                    {req.businessContext.businessDescription}
                  </p>
                </div>
              )}

              <div className={styles.tuningBox}>
                <h4 className={styles.boxTitle}>🛠️ HAND-TUNING (INJECT RULES)</h4>
                <textarea 
                  className={styles.textarea}
                  placeholder="Enter initial rules (one per line)...&#10;e.g. Always mention SOC2 compliance&#10;e.g. Use a formal tone"
                  value={tuningRules[req.id] || ''}
                  onChange={(e) => setTuningRules(prev => ({ ...prev, [req.id]: e.target.value }))}
                />
              </div>

              <button 
                className={styles.approveBtn}
                onClick={() => handleApprove(req.id)}
                disabled={isSubmitting[req.id]}
              >
                {isSubmitting[req.id] ? 'Approving...' : 'Approve & Seed Rules'}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
