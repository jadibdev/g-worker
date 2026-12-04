import { services } from '@/lib/services';

export const dynamic = 'force-dynamic';

/**
 * GET /api/health: the container healthcheck and the CI compose smoke test.
 * Answers 200 once the config validates and the services are built, so a
 * dashboard started with a bad `.env` reports unhealthy instead of failing on
 * its first real request. It does not query Postgres or call the model.
 */
export function GET(): Response {
  try {
    services.getServices();
    return new Response('ok', { status: 200, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  } catch (err) {
    // ConfigError messages name variables, never their values; still, keep them in the log only.
    console.error('[Health] Services unavailable:', err instanceof Error ? err.message : err);
    return new Response('unavailable', { status: 503, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  }
}
