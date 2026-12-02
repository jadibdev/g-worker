import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ActivityItem from '../src/components/ActivityItem';
import ContextRequestCard from '../src/components/ContextRequestCard';
import EmailThreadCard from '../src/components/EmailThreadCard';
import TracePanel, { TraceDetails } from '../src/components/TracePanel';
import { DashboardDataProvider } from '../src/data/DashboardDataProvider';
import type { DashboardActivity } from '../src/data/types';
import { parseTrace } from '../src/lib/trace';
import { resolveThreadDraft } from '../src/lib/threadDraft';
import { InMemoryDataSource } from './helpers/inMemoryDataSource';
import { trace } from './helpers/traceFixture';

const details = (raw: unknown) => renderToStaticMarkup(<TraceDetails trace={parseTrace(raw)!} />);

describe('TracePanel', () => {
  it('is collapsed by default behind a labelled button', () => {
    const html = renderToStaticMarkup(<TracePanel trace={trace} />);
    const [, panelId] = html.match(/<button type="button"[^>]*aria-expanded="false" aria-controls="([^"]+)"/)!;
    expect(html).toContain(`<div id="${panelId}" hidden=""></div>`);
    expect(html).toContain('Why?');
    expect(html).not.toContain('Wants a quote');
  });

  it.each([undefined, null, {}, [], 'text', 7, { version: 1, steps: [] }, { steps: 'nope', model: null }])(
    'renders nothing for %j',
    raw => {
      expect(renderToStaticMarkup(<TracePanel trace={raw} />)).toBe('');
    },
  );

  it('shows models, timings, every step and the decision', () => {
    const html = details(trace);
    for (const text of [
      'fast-model', 'smart-model',
      '210 ms', 'Wants a quote',
      'pricing.pdf, warranty.md', '>3<', '12,345 characters',
      'Draft attempt 1', '2.4 s', 'First draft text', 'MEDIUM', 'Price list',
      'Judge attempt 1', 'Invents a discount', 'Faithfulness', 'Judge attempt 2',
      'Drafted a reply', 'Confident enough to draft.',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('doesn&#x27;t know');
  });

  it('renders model output as text, never as HTML', () => {
    const attack = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const html = details({
      version: 1,
      model: { fast: attack },
      steps: [
        { kind: 'triage', output: { senderIntent: attack } },
        { kind: 'context', cabinetFiles: [attack] },
        { kind: 'draft', output: { draftResponse: attack } },
        { kind: 'judge', output: { critique: attack } },
        { kind: 'decision', action: attack, reason: attack },
        { kind: attack },
      ],
    });
    expect(html).not.toMatch(/<img|<script/);
    expect(html.match(/&lt;img/g)).toHaveLength(8);
  });

  it('tolerates unknown versions, unknown steps and wrong field types', () => {
    const html = details({
      version: 9,
      steps: [
        null,
        'text',
        { kind: 'telepathy', ms: 3 },
        { kind: 'triage' },
        { kind: 'context', cabinetFiles: 'x', rulesApplied: '3', promptChars: null },
        { kind: 'draft', attempt: {}, output: { draftResponse: { a: 1 }, requirements: [1, null, 'ok'] } },
        { kind: 'judge', ms: NaN, output: null },
        { kind: 'decision', action: 'constructor' },
      ],
    });
    expect(html).toContain('doesn&#x27;t know');
    expect(html).toContain('telepathy');
    expect(html).toContain('>ok<');
    expect(html).toContain('>constructor<');
    expect(html).not.toMatch(/NaN|undefined|\[object/);
  });
});

describe('cards with a trace', () => {
  const source = new InMemoryDataSource({ client: { hasRefreshToken: true }, activities: [], cabinet: [] });
  const render = (card: React.ReactNode) =>
    renderToStaticMarkup(<DashboardDataProvider source={source}>{card}</DashboardDataProvider>);
  const panels = (html: string) => (html.match(/Why\?/g) ?? []).length;
  const thread = (...activities: Partial<DashboardActivity>[]) =>
    render(
      <EmailThreadCard
        activities={activities.map((a, i) => ({ id: `a${i}`, timestamp: '2026-12-01T00:00:00Z', threadId: 't', ...a }))}
        cabinetItems={[]}
        onDraftEdit={() => {}}
      />,
    );

  it('shows one panel on draft, sent, Amber and other threads, none without a trace', () => {
    expect(panels(thread({ draftBody: 'Hi', trace }))).toBe(1);
    expect(panels(thread({ draftBody: 'Hi', type: 'sent', trace }))).toBe(1);
    expect(panels(thread({ type: 'context_needed', missingContext: 'Rates?', draftBody: 'Hi', trace }))).toBe(1);
    expect(panels(thread({ description: 'Logged', trace }))).toBe(1);
    expect(panels(thread({ draftBody: 'Hi' }))).toBe(0);
  });

  it('shows each run on a thread with both an Amber card and a draft', () => {
    expect(panels(thread({ type: 'context_needed', trace }, { draftBody: 'Hi', trace }))).toBe(2);
  });

  it('shows the panel on standalone cards', () => {
    const item = { id: 'a', description: 'd', timestamp: '2026-12-01T00:00:00Z' };
    expect(panels(render(<ActivityItem {...item} category="LEAD" trace={trace} />))).toBe(1);
    expect(panels(render(<ActivityItem {...item} category="LEAD" />))).toBe(0);
    expect(panels(render(<ContextRequestCard activity={{ ...item, trace }} cabinetItems={[]} />))).toBe(1);
  });
});

describe('resolveThreadDraft', () => {
  const draft = (id: string, draftBody: string): DashboardActivity => ({ id, draftBody, timestamp: '' });

  it('follows new data until the user edits', () => {
    expect(resolveThreadDraft([draft('a', 'v1')], undefined).draftText).toBe('v1');
    expect(resolveThreadDraft([draft('a', 'v2')], undefined).draftText).toBe('v2');
  });

  it('keeps the edit, and the message it answers, when polls bring new drafts', () => {
    const edit = { activityId: 'a', text: 'my words' };
    expect(resolveThreadDraft([draft('a', 'v2')], edit).draftText).toBe('my words');
    const result = resolveThreadDraft([draft('b', 'newer'), draft('a', 'v1')], edit);
    expect(result).toMatchObject({ draftActivity: { id: 'a' }, draftText: 'my words' });
    expect(resolveThreadDraft([draft('a', 'v1')], { activityId: 'a', text: '' }).draftText).toBe('');
  });

  it('never applies an edit to another message', () => {
    expect(resolveThreadDraft([draft('b', 'newer')], { activityId: 'a', text: 'my words' })).toMatchObject({
      draftActivity: { id: 'b' },
      draftText: 'newer',
    });
  });
});
