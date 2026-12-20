import type { DashboardClient } from '../data/types';

export type FirstVisitStage = 'start' | 'learning' | 'drafting';

/**
 * The hosted trial's first visit: one focused screen instead of empty tabs,
 * until the first results arrive. `null` means the normal dashboard, which is
 * all a self-hosted instance or the demo ever shows.
 */
export function firstVisitStage(client: DashboardClient | null, scanRunning: boolean): FirstVisitStage | null {
  if (!client?.hasRefreshToken || !client.allowanceEnforced || client.activities?.length) return null;
  const learned = Boolean(client.businessContext) || client.scanStatus === 'complete';
  if (learned) return scanRunning ? 'drafting' : null;
  return scanRunning || client.scanStatus === 'scanning' ? 'learning' : 'start';
}
