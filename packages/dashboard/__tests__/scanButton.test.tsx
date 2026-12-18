import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import fixturesJson from '../demo/fixtures.json';
import ScanButton, { messageAfterScan } from '../src/components/ScanButton';
import { DashboardDataProvider } from '../src/data/DashboardDataProvider';
import { DemoDataSource } from '../src/data/demoDataSource';
import type { DemoFixtures } from '../src/data/demoFixtures';

const source = Object.assign(new DemoDataSource(fixturesJson as unknown as DemoFixtures, { storage: () => null }), {
  scanAndDraft: async () => ({ status: 'synced' as const, processed: 0, failed: 0, deferred: 0, done: true, allowanceExhausted: false }),
});
const render = (limitReached: boolean, onboarding = false) =>
  renderToStaticMarkup(
    <DashboardDataProvider source={source}>
      <ScanButton limitReached={limitReached} onboarding={onboarding} />
    </DashboardDataProvider>,
  );

describe('ScanButton at the allowance limit', () => {
  it('is disabled and says why, so a reload at the limit explains itself', () => {
    const html = render(true);
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain('Stopped: no emails left in your allowance.');
  });

  it('does not hint at a first scan it will not run', () => {
    expect(render(false, true)).toContain('Your first scan starts');
    expect(render(true, true)).not.toContain('Your first scan starts');
  });

  it('replaces "Done" with the limit once the last slot is used, without a reload', () => {
    expect(messageAfterScan('Done. Your inbox is up to date.', true, false)).toBe('Stopped: no emails left in your allowance.');
    expect(messageAfterScan('Done. Your inbox is up to date.', true, true)).toBe('Done. Your inbox is up to date.');
    expect(messageAfterScan('Done. Your inbox is up to date.', false, false)).toBe('Done. Your inbox is up to date.');
  });

  it('is enabled and silent below the limit', () => {
    const html = render(false);
    expect(html).not.toMatch(/<button[^>]*disabled/);
    expect(html).not.toContain('allowance');
  });
});
