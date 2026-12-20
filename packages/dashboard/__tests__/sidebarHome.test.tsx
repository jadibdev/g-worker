import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => state.pathname }));

import Sidebar from '../src/components/Sidebar';
import { HomeHrefProvider } from '../src/lib/homeHref';

const homeTab = (pathname: string, homeHref?: string) => {
  state.pathname = pathname;
  const sidebar = <Sidebar agentActive={false} onToggleAgent={() => {}} disabled />;
  const html = renderToStaticMarkup(
    homeHref ? <HomeHrefProvider value={homeHref}>{sidebar}</HomeHrefProvider> : sidebar,
  );
  return html.match(/<a[^>]*>Home<\/a>/)![0];
};

describe("the sidebar's Home tab", () => {
  it('keeps a signed-out hosted visitor in the dashboard, not on the landing page', () => {
    expect(homeTab('/cabinet', '/start')).toContain('href="/start"');
    expect(homeTab('/start', '/start')).toMatch(/class="[^"]*active/);
  });

  it('leads to / everywhere else', () => {
    expect(homeTab('/cabinet')).toContain('href="/"');
    expect(homeTab('/')).toMatch(/class="[^"]*active/);
  });
});
