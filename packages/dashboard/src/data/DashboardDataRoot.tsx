'use client';

import { DashboardDataProvider } from './DashboardDataProvider';
import { ServerDataSource } from './serverDataSource';
import type { DashboardDataSource } from './types';

/** The one place that chooses the data source for the whole app. */
const source: DashboardDataSource = new ServerDataSource();

export default function DashboardDataRoot({ children }: { children: React.ReactNode }) {
  return <DashboardDataProvider source={source}>{children}</DashboardDataProvider>;
}
