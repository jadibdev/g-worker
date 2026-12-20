import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixturesJson from '../demo/fixtures.json';
import ContextRequestCard from '../src/components/ContextRequestCard';
import DemoBanner from '../src/components/DemoBanner';
import EmailThreadCard from '../src/components/EmailThreadCard';
import MockGmailPane from '../src/components/MockGmailPane';
import { DashboardDataProvider } from '../src/data/DashboardDataProvider';
import { DemoDataSource } from '../src/data/demoDataSource';
import type { DemoFixtures } from '../src/data/demoFixtures';
import type { DashboardActivity } from '../src/data/types';

const fixtures = fixturesJson as unknown as DemoFixtures;
const RATES = 'amber_thread-msg-rates';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function demoActivities() {
  const read = await new DemoDataSource(fixtures, { storage: () => null }).getClient();
  if (!read.ok || !read.client) throw new Error('no client');
  return read.client.activities ?? [];
}

const render = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <DashboardDataProvider source={new DemoDataSource(fixtures, { storage: () => null })}>{node}</DashboardDataProvider>,
  );

describe('DashboardDataRoot', () => {
  /** Which source the app gets, and what the root renders around it. */
  async function renderRoot() {
    const { default: DashboardDataRoot } = await import('../src/data/DashboardDataRoot');
    const { DemoDataSource: FreshDemoDataSource } = await import('../src/data/demoDataSource');
    const { useDataSource: useFreshDataSource } = await import('../src/data/DashboardDataProvider');
    let isDemo: boolean | undefined;
    function Probe() {
      isDemo = useFreshDataSource() instanceof FreshDemoDataSource;
      return null;
    }
    const html = renderToStaticMarkup(<DashboardDataRoot><Probe /></DashboardDataRoot>);
    return { html, isDemo };
  }

  it('uses the demo source and shows the demo banner with DEMO_MODE=1', async () => {
    vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', '1');
    const { html, isDemo } = await renderRoot();
    expect(isDemo).toBe(true);
    expect(html).toContain('Demo: sample inbox, no real email.');
    expect(html).toContain('Reset demo');
  });

  it('uses the server source and no banner otherwise', async () => {
    const { html, isDemo } = await renderRoot();
    expect(isDemo).toBe(false);
    expect(html).not.toContain('Demo:');
  });
});

describe('DemoBanner', () => {
  it('reads "Demo: sample inbox, no real email." and labels the run', () => {
    const html = renderToStaticMarkup(
      <DemoBanner runLabel="Recorded run · gemini-x · 2026-12-13" placeholder={false} onReset={async () => {}} />,
    );
    expect(html).toContain('Demo: sample inbox, no real email.');
    expect(html).toContain('Recorded run · gemini-x · 2026-12-13');
  });

  it('leads back to the landing page, where the visitor can sign in', () => {
    const html = renderToStaticMarkup(<DemoBanner runLabel="" placeholder={false} onReset={async () => {}} />);
    expect(html).toMatch(/<a href="https:\/\/gworker\.vercel\.app"[^>]*>Try G-worker<\/a>/);
  });
});

describe('Amber card in demo mode', () => {
  it('offers the recorded answers as buttons instead of a free-text box (only in demo mode)', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    const card = (await demoActivities()).find(a => a.id === RATES)!;
    const html = render(<ContextRequestCard activity={card} cabinetItems={[]} />);
    for (const answer of fixtures.amberAnswers[RATES]) expect(html).toContain(answer.text.replace(/'/g, '&#x27;'));
    expect(html).toContain('Demo: pick an answer');
    expect(html).not.toContain('<textarea');
    expect(html).toContain('Why?');

    vi.stubEnv('DEMO_MODE', '');
    const normal = render(<ContextRequestCard activity={card} cabinetItems={[]} />);
    expect(normal).toContain('<textarea');
    expect(normal).not.toContain('Demo: pick an answer');
  });

  it('says so when a card has no recorded answers', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    const card = (await demoActivities()).find(a => a.id === 'amber_thread-msg-injection')!;
    const html = render(<ContextRequestCard activity={card} cabinetItems={[]} />);
    expect(html).toContain('this card has no recorded answers');
    expect(html).not.toContain('<textarea');
  });
});

describe('"Why?" on every demo card', () => {
  it('renders a trace panel on each card and each recorded redraft', async () => {
    const cards: DashboardActivity[][] = [
      ...(await demoActivities()).map(a => [a]),
      ...Object.values(fixtures.amberAnswers).flat().map(answer => [answer.outcome.activity]),
    ];
    for (const activities of cards) {
      const html = render(<EmailThreadCard activities={activities} cabinetItems={[]} onDraftEdit={() => {}} />);
      expect(html, String(activities[0].id)).toContain('Why?');
    }
  });
});

describe('MockGmailPane', () => {
  it('shows what Approve & Send would have sent, and nothing before that', async () => {
    const source = new DemoDataSource(fixtures, { storage: () => null, now: () => new Date('2026-12-13T10:00:00Z') });
    const before = await source.getClient();
    expect(renderToStaticMarkup(<MockGmailPane activities={before.ok ? before.client!.activities! : []} />)).toContain('Nothing sent yet');

    await source.approveAndSendDraft('draft_thread-msg-warranty_msg-warranty', 'Hi Casey, edited.');
    const after = await source.getClient();
    const html = renderToStaticMarkup(<MockGmailPane activities={after.ok ? after.client!.activities! : []} />);
    expect(html).toContain('To: Casey Morgan &lt;casey.morgan@example.com&gt;');
    expect(html).toContain('Re: Is this covered? Heat pump you installed in April');
    expect(html).toContain('Hi Casey, edited.');
    expect(html).toContain('Simulated');
  });

  // The recording's sent draft has no attachment, so the attachment line is checked on its own.
  it('lists the attachments of a sent draft', () => {
    const sent = { id: 'sent-1', type: 'sent', status: 'sent', isSent: true, sentAt: '2026-12-13T10:00:00Z', sender: 'A <a@example.com>', subject: 'Prices', draftBody: 'Attached.', attachments: ['Oasis_Pricing_Guide_2026.md'] } as DashboardActivity;
    expect(renderToStaticMarkup(<MockGmailPane activities={[sent]} />)).toContain('Oasis_Pricing_Guide_2026.md');
  });
});
