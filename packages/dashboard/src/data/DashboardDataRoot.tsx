'use client';

import DemoBanner from '../components/DemoBanner';
import fixtures from '../../demo/fixtures.json';
import { isDemoMode } from '../lib/demoMode';
import { DashboardDataProvider } from './DashboardDataProvider';
import { DemoDataSource } from './demoDataSource';
import { demoRunLabel } from './demoFixtures';
import type { DemoFixtures } from './demoFixtures';
import { ServerDataSource } from './serverDataSource';
import type { DashboardDataSource } from './types';

/**
 * The one place that chooses the data source for the whole app: the server
 * actions, or in demo mode (DEMO_MODE=1 at build) the recorded run played back
 * in the browser.
 */
const demo = isDemoMode() ? new DemoDataSource(fixtures as unknown as DemoFixtures) : null;
const source: DashboardDataSource = demo ?? new ServerDataSource();

export default function DashboardDataRoot({ children }: { children: React.ReactNode }) {
  return (
    <DashboardDataProvider source={source}>
      {children}
      {demo && <DemoBanner runLabel={demoRunLabel(demo.fixtures)} placeholder={demo.fixtures.placeholder} onReset={() => demo.reset()} />}
    </DashboardDataProvider>
  );
}
