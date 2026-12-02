'use client';

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { DashboardFeed } from './dashboardFeed';
import type { DashboardState, DashboardView } from './dashboardFeed';
import type { DashboardDataSource } from './types';

const DataSourceContext = createContext<DashboardDataSource | null>(null);

export function DashboardDataProvider({
  source,
  children,
}: {
  source: DashboardDataSource;
  children: React.ReactNode;
}) {
  return <DataSourceContext.Provider value={source}>{children}</DataSourceContext.Provider>;
}

/** The source itself, for components that only change data. */
export function useDataSource(): DashboardDataSource {
  const source = useContext(DataSourceContext);
  if (!source) throw new Error('useDataSource must be used inside DashboardDataProvider');
  return source;
}

/** A page's live data, kept fresh while the page is mounted. Call it once per page. */
export function useDashboardData(view: DashboardView): DashboardState & {
  source: DashboardDataSource;
  toggleWorker: (active: boolean) => Promise<void>;
} {
  const source = useDataSource();
  const feed = useMemo(() => new DashboardFeed(source, view), [source, view]);
  const state = useSyncExternalStore(feed.subscribe, feed.getState, feed.getState);
  useEffect(() => feed.start(), [feed]);
  return { ...state, source, toggleWorker: feed.toggleWorker };
}
