import { describe, expect, it } from 'vitest';
import type { DashboardClient } from '../src/data/types';
import { firstVisitStage } from '../src/lib/firstVisit';

const hosted = (patch: Partial<DashboardClient> = {}): DashboardClient => ({
  hasRefreshToken: true,
  allowanceEnforced: true,
  scanStatus: 'pending',
  activities: [],
  ...patch,
});
const learned = { scanStatus: 'complete', businessContext: { businessName: 'Oasis' } };
const activity = { id: 1, timestamp: '2026-12-20T00:00:00Z' };

describe('firstVisitStage', () => {
  it('walks a new hosted account from start to its first results', () => {
    expect(firstVisitStage(hosted(), false)).toBe('start');
    expect(firstVisitStage(hosted(), true)).toBe('learning'); // before the next poll sees `scanning`
    expect(firstVisitStage(hosted({ scanStatus: 'scanning' }), true)).toBe('learning');
    expect(firstVisitStage(hosted(learned), true)).toBe('drafting');
    expect(firstVisitStage(hosted({ ...learned, activities: [activity] }), true)).toBeNull();
  });

  it('offers the start again after a failed learning scan', () => {
    expect(firstVisitStage(hosted({ scanStatus: 'failed' }), false)).toBe('start');
  });

  it('shows the normal dashboard when a finished scan found nothing', () => {
    expect(firstVisitStage(hosted(learned), false)).toBeNull();
  });

  it('never shows signed out, or where the allowance is not enforced (self-hosted, demo)', () => {
    expect(firstVisitStage(null, false)).toBeNull();
    expect(firstVisitStage(hosted({ hasRefreshToken: false }), false)).toBeNull();
    expect(firstVisitStage(hosted({ allowanceEnforced: false, scanStatus: 'scanning' }), true)).toBeNull();
  });
});
