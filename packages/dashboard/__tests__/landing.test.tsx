import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ demo: false, enforce: true, configError: false, userId: null as string | null }));

vi.mock('../src/lib/demoMode', () => ({ isDemoMode: () => state.demo }));
vi.mock('../src/lib/session', () => ({ getUserId: async () => state.userId }));
vi.mock('../src/lib/services', () => ({
  services: {
    get config() {
      if (state.configError) throw new Error('bad config');
      return { allowance: { enforce: state.enforce } };
    },
  },
}));

import Landing from '../src/components/Landing';
import { showsLanding } from '../src/lib/landing';

beforeEach(() => {
  Object.assign(state, { demo: false, enforce: true, configError: false, userId: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('showsLanding', () => {
  it('shows the landing page to a signed-out visitor of the hosted trial', async () => {
    expect(await showsLanding()).toBe(true);
  });

  it.each([
    ['signed in', { userId: 'a@example.com' }],
    ['self-hosted', { enforce: false }],
    ['the demo', { demo: true }],
    ['an unreadable config', { configError: true }],
  ])('goes straight to the dashboard: %s', async (_name, patch) => {
    Object.assign(state, patch);
    expect(await showsLanding()).toBe(false);
  });
});

it('leads Try G-worker to the dashboard sign-in, not straight to Google', () => {
  const html = renderToStaticMarkup(<Landing />);
  expect(html).toMatch(/<a href="\/start"[^>]*>Try G-worker<\/a>/);
  expect(html).not.toContain('/api/auth/google');
});
