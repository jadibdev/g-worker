import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixturesJson from '../demo/fixtures.json';
import ScanButton, { messageAfterScan, scanResult } from '../src/components/ScanButton';
import { DashboardDataProvider } from '../src/data/DashboardDataProvider';
import { DemoDataSource } from '../src/data/demoDataSource';
import type { TrialLimit } from '../src/lib/allowance';
import type { DemoFixtures } from '../src/data/demoFixtures';

const source = Object.assign(new DemoDataSource(fixturesJson as unknown as DemoFixtures, { storage: () => null }), {
  scanAndDraft: async () => ({ status: 'synced' as const, processed: 0, failed: 0, deferred: 0, done: true, allowanceExhausted: false }),
});
const render = (limit: TrialLimit | null, onboarding = false) =>
  renderToStaticMarkup(
    <DashboardDataProvider source={source}>
      <ScanButton limit={limit} onboarding={onboarding} />
    </DashboardDataProvider>,
  );

describe('ScanButton at the allowance limit', () => {
  it('is disabled and says why, so a reload at the limit explains itself', () => {
    const html = render('allowance');
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('Stopped: no emails left in your allowance.');
  });

  it('does not hint at a first scan it will not run', () => {
    expect(render(null, true)).toContain('Your first scan starts');
    expect(render('allowance', true)).not.toContain('Your first scan starts');
  });

  it('replaces "Done" with the limit once the last slot is used, without a reload', () => {
    expect(messageAfterScan('', 'allowance', false)).toBe('Stopped: no emails left in your allowance.');
    expect(messageAfterScan('', 'allowance', true)).toBe('');
    expect(messageAfterScan('', null, false)).toBe('');
  });

  it('names the other limit when the emails it may check ran out', () => {
    const html = render('checked');
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('Come back tomorrow');
    expect(html).not.toContain('allowance');
  });

  it('says what a scan found', () => {
    expect(scanResult({ processed: 0, drafted: 0, questions: 0 })).toBe('No new email since your last scan.');
    expect(scanResult({ processed: 41, drafted: 0, questions: 0 })).toBe('41 emails checked. None needed a reply.');
    expect(scanResult({ processed: 1, drafted: 1, questions: 0 })).toBe('1 email checked. Found 1 draft (Drafts Ready).');
    expect(scanResult({ processed: 12, drafted: 3, questions: 1 })).toBe('12 emails checked. Found 1 question (Needs Attention) and 3 drafts (Drafts Ready).');
  });

  it('is enabled and silent below the limit', () => {
    const html = render(null);
    expect(html).not.toMatch(/<button[^>]*disabled/);
    expect(html).not.toContain('allowance');
  });
});
