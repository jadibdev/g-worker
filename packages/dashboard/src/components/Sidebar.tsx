'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Logo from './Logo';
import ToggleSwitch from './ToggleSwitch';
import StatusDot from './StatusDot';
import styles from '../styles/components/sidebar.module.css';

interface SidebarProps {
  agentActive: boolean;
  onToggleAgent: (active: boolean) => void;
  disabled?: boolean;
  isWorkerLive?: boolean;
  activeTab?: string;
  onTabChange?: (tab: string) => void;
}

export default function Sidebar({ 
  agentActive, 
  onToggleAgent, 
  disabled = false, 
  isWorkerLive = false,
  activeTab = 'home',
  onTabChange
}: SidebarProps) {
  const pathname = usePathname();

  return (
    <aside className={styles.sidebar}>
      <div className={styles.top}>
        <div className={styles.logoWrapper}>
          <Logo small />
        </div>
        
        <div className={styles.mobileToggle}>
          <ToggleSwitch checked={isWorkerLive && agentActive} onChange={onToggleAgent} disabled={disabled} />
          <div className={styles.mobileStatusDot}>
            <StatusDot 
              status={disabled ? 'paused' : (!isWorkerLive ? 'paused' : (agentActive ? 'active' : 'paused'))} 
              label="" 
            />
          </div>
        </div>

        <nav className={styles.nav}>
          <Link 
            href="/"
            onClick={() => onTabChange?.('home')} 
            className={`${styles.link} ${(pathname === '/' && activeTab === 'home') ? styles.active : ''}`}
          >
            Home
          </Link>
          <Link 
            href="/cabinet"
            className={`${styles.link} ${pathname === '/cabinet' ? styles.active : ''}`}
          >
            Cabinet
          </Link>
          <Link 
            href="/settings"
            className={`${styles.link} ${pathname === '/settings' ? styles.active : ''}`}
          >
            Settings
          </Link>
        </nav>
      </div>
      <div className={styles.bottom}>
        <div className={styles.statusBox}>
          <span className={styles.statusLabel}>OPERATOR STATUS</span>
          <ToggleSwitch checked={isWorkerLive && agentActive} onChange={onToggleAgent} disabled={disabled} />
          <div className={styles.statusIndicator}>
            <StatusDot 
              status={disabled ? 'paused' : (!isWorkerLive ? 'paused' : (agentActive ? 'active' : 'paused'))} 
              label={disabled ? 'Offline' : (!isWorkerLive ? 'Offline' : (agentActive ? 'Active' : 'Paused'))} 
            />
          </div>
        </div>
      </div>
    </aside>
  );
}
