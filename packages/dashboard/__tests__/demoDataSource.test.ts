import { describe, expect, it, vi } from 'vitest';
import fixturesJson from '../demo/fixtures.json';
import { DEMO_STORAGE_KEY, DemoDataSource } from '../src/data/demoDataSource';
import type { DemoStorage } from '../src/data/demoDataSource';
import { demoRunLabel } from '../src/data/demoFixtures';
import type { DemoFixtures } from '../src/data/demoFixtures';
import type { DashboardActivity } from '../src/data/types';
import { parseTrace } from '../src/lib/trace';

const fixtures = fixturesJson as unknown as DemoFixtures;
const RATES = 'amber_thread-msg-rates';
// The recording's one first-pass draft (lead, support, rates and injection are Amber cards).
const WARRANTY_DRAFT = 'draft_thread-msg-warranty_msg-warranty';
const NOW = new Date('2026-12-13T10:00:00.000Z');

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const storage: DemoStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
  return { storage, data };
}

function demo(storage = memoryStorage().storage) {
  return new DemoDataSource(fixtures, { storage: () => storage, now: () => NOW });
}

async function activities(source: DemoDataSource): Promise<DashboardActivity[]> {
  const read = await source.getClient();
  if (!read.ok || !read.client) throw new Error('no client');
  return read.client.activities ?? [];
}

const find = async (source: DemoDataSource, id: string) => (await activities(source)).find(a => a.id === id);
const answersFor = (id: string) => fixtures.amberAnswers[id];

describe('DemoDataSource', () => {
  it('serves the recording as a signed-in client, so there is no login wall, and does not poll', async () => {
    const source = demo();
    expect(source.polled).toBe(false);
    const read = await source.getClient();
    expect(read).toMatchObject({ ok: true, client: { hasRefreshToken: true, email: fixtures.client.email, scanStatus: 'complete' } });
    expect((await activities(source)).map(a => a.id)).toEqual(fixtures.activities.map(a => a.id));
    expect(await source.getCabinetItems()).toEqual(fixtures.cabinet);
    expect(await source.getClientMeta()).not.toHaveProperty('activities');
  });

  it('constructs without touching storage (server render)', () => {
    const storage = vi.fn(() => null);
    new DemoDataSource(fixtures, { storage });
    expect(storage).not.toHaveBeenCalled();
  });

  it('has a trace on every card and every recorded redraft (the "Why?" panel)', async () => {
    for (const activity of await activities(demo())) expect(parseTrace(activity.trace), String(activity.id)).not.toBeNull();
    for (const answer of Object.values(fixtures.amberAnswers).flat()) expect(parseTrace(answer.outcome.activity.trace)).not.toBeNull();
  });

  it('Approve & Send moves the draft to sent, with the edited text, and sends nothing', async () => {
    const source = demo();
    const onChange = vi.fn();
    source.subscribe(onChange);
    await source.approveAndSendDraft(WARRANTY_DRAFT, 'Edited reply');

    expect(await find(source, WARRANTY_DRAFT)).toMatchObject({
      type: 'sent',
      status: 'sent',
      isSent: true,
      draftBody: 'Edited reply',
      sentAt: NOW.toISOString(),
    });
    expect((await source.getClientMeta())?.draftsSent).toBe(1);
    expect(onChange).toHaveBeenCalledTimes(1);

    await source.approveAndSendDraft(WARRANTY_DRAFT); // a second click changes nothing
    expect((await source.getClientMeta())?.draftsSent).toBe(1);
  });

  it('offers the suggested answers on the Amber card, and plays back the recorded redraft for the one picked', async () => {
    const source = demo();
    const card = await find(source, RATES);
    const answers = answersFor(RATES);
    expect(card?.suggestedAnswers).toEqual(answers.map(({ id, text }) => ({ id, text })));

    const picked = answers[1];
    await source.submitContext(RATES, picked.text);

    const after = await activities(source);
    expect(after.find(a => a.id === RATES && a.type === 'context_needed')).toBeUndefined();
    const redraft = after.find(a => a.id === picked.outcome.activity.id);
    expect(redraft).toEqual(picked.outcome.activity);
    expect(parseTrace(redraft?.trace)).not.toBeNull();
  });

  it.each(answersFor(RATES).map(a => [a.id, a] as const))('each suggested answer leads to its own redraft (%s)', async (_id, answer) => {
    const source = demo();
    await source.submitContext(RATES, answer.text);
    expect(await find(source, answer.outcome.activity.id as string)).toMatchObject({ draftBody: answer.outcome.activity.draftBody });
  });

  it('refuses free text and a second answer, explicitly, and still notifies', async () => {
    const source = demo();
    const onChange = vi.fn();
    source.subscribe(onChange);
    await expect(source.submitContext(RATES, 'something I typed')).rejects.toThrow(/suggested answers/);
    expect(onChange).toHaveBeenCalledTimes(1);

    await source.submitContext(RATES, answersFor(RATES)[0].text);
    await expect(source.submitContext(RATES, answersFor(RATES)[1].text)).rejects.toThrow(/suggested answers/);
  });

  it('settings toggles change the client', async () => {
    const source = demo();
    await source.setWorkerActive(false);
    await source.setTone('Short & Direct');
    expect(await source.getClientMeta()).toMatchObject({ workerActive: false, tone: 'Short & Direct' });
  });

  it('Cabinet upload keeps the file name only (never reads the file), replaces a same-name file, and removes', async () => {
    const source = demo();
    const file = new File(['secret contents'], 'Price_List.pdf', { type: 'application/pdf' });
    const read = vi.spyOn(file, 'arrayBuffer');
    const text = vi.spyOn(file, 'text');

    const res = await source.uploadToCabinet({ file, type: 'Pricing' });
    expect(res).toMatchObject({ success: true, item: { name: 'Price_List.pdf', type: 'Pricing', size: 15 } });
    expect(read).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
    expect(JSON.stringify(await source.getCabinetItems())).not.toContain('secret contents');

    await source.uploadToCabinet({ file: new File(['x'], 'price_list.PDF') });
    const names = (await source.getCabinetItems()).map(f => f.name);
    expect(names.filter(n => n.toLowerCase() === 'price_list.pdf')).toEqual(['price_list.PDF']);

    const [first] = await source.getCabinetItems();
    expect(await source.removeFromCabinet(first.id)).toEqual({ success: true });
    expect((await source.getCabinetItems()).map(f => f.id)).not.toContain(first.id);
    expect(await source.removeFromCabinet('nope')).toMatchObject({ success: false });
  });

  it('keeps every change in localStorage, so a reload shows it', async () => {
    const { storage, data } = memoryStorage();
    await demo(storage).approveAndSendDraft(WARRANTY_DRAFT);
    expect(data.has(DEMO_STORAGE_KEY)).toBe(true);
    expect(await find(demo(storage), WARRANTY_DRAFT)).toMatchObject({ isSent: true });
  });

  it('reset() restores the recording, here and in storage', async () => {
    const { storage } = memoryStorage();
    const source = demo(storage);
    await source.approveAndSendDraft(WARRANTY_DRAFT);
    await source.submitContext(RATES, answersFor(RATES)[0].text);
    await source.setWorkerActive(false);
    await source.reset();

    for (const s of [source, demo(storage)]) {
      expect((await activities(s)).map(a => a.id)).toEqual(fixtures.activities.map(a => a.id));
      expect((await find(s, RATES))?.suggestedAnswers).toHaveLength(answersFor(RATES).length);
      expect(await s.getClientMeta()).toMatchObject({ workerActive: true, draftsSent: 0 });
    }
  });

  it('starts from the recording when storage is corrupt, from another recording, or unavailable', async () => {
    const corrupt = memoryStorage({ [DEMO_STORAGE_KEY]: '{not json' }).storage;
    const stale = memoryStorage({ [DEMO_STORAGE_KEY]: JSON.stringify({ fixturesId: 'old', activities: [], cabinet: [] }) }).storage;
    const throwing: DemoStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    for (const storage of [corrupt, stale, throwing]) {
      const source = demo(storage);
      expect((await activities(source)).length).toBe(fixtures.activities.length);
      await source.approveAndSendDraft(WARRANTY_DRAFT); // still works in memory
      expect(await find(source, WARRANTY_DRAFT)).toMatchObject({ isSent: true });
    }
  });
});

describe('demoRunLabel', () => {
  const base = { ...fixtures, placeholder: false, recording: { provider: 'google', models: { fast: 'm', smart: 'm' }, recordedAt: '2026-12-13' } };

  it('labels a recording with its model and date', () => {
    expect(demoRunLabel(base)).toBe('Recorded run · m · 2026-12-13');
    expect(demoRunLabel({ ...base, recording: { ...base.recording, models: { fast: 'f', smart: 's' } } })).toBe(
      'Recorded run · s (drafts) + f (triage) · 2026-12-13',
    );
  });

  it('never calls placeholder data a recording', () => {
    expect(demoRunLabel({ ...base, placeholder: true })).toBe('Placeholder data · not a recorded run');
  });
});
