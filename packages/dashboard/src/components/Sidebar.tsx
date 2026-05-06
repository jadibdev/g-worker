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
}

export default function Sidebar({ agentActive, onToggleAgent }: SidebarProps) {
  const pathname = usePathname();

  return (
    <aside className={styles.sidebar}>
      <div className={styles.top}>
        <div className={styles.logoWrapper}>
          <Logo small />
        </div>
        <nav className={styles.nav}>
          <Link href="/" className={`${styles.link} ${pathname === '/' ? styles.active : ''}`}>
            Home
          </Link>
          <Link href="/settings" className={`${styles.link} ${pathname === '/settings' ? styles.active : ''}`}>
            Settings
          </Link>
        </nav>
      </div>
      <div className={styles.bottom}>
        <div className={styles.statusBox}>
          <span className={styles.statusLabel}>AGENT STATUS</span>
          <ToggleSwitch checked={agentActive} onChange={onToggleAgent} />
          <div className={styles.statusIndicator}>
            <StatusDot status={agentActive ? 'active' : 'paused'} label={agentActive ? 'Active' : 'Paused'} />
          </div>
        </div>
      </div>
    </aside>
  );
}
