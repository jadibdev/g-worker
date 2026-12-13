import type { APIRoute } from 'astro';

// /demo and /demo/ -> the public G-worker demo (its own Vercel project).
// An endpoint rather than Astro's `redirects` config: for an external
// destination Astro's runtime ignores the configured status and answers 301,
// which is what /demo/ would get. 307 keeps it temporary so the target can
// move later (e.g. to a custom subdomain).
export const prerender = false;

const DEMO_URL = 'https://gworker-demo.vercel.app';

// GET and HEAD only: it's a link, so other methods aren't forwarded to the demo
// (a 307 would replay them there). Astro answers other methods itself.
const redirect: APIRoute = () =>
  new Response(null, { status: 307, headers: { Location: DEMO_URL } });

export const GET = redirect;
export const HEAD = redirect;
