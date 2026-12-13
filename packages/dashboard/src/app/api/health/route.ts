import { services } from '@/lib/services';
import { isDemoMode } from '@/lib/demoMode';

export const dynamic = 'force-dynamic';

/**
 * GET /api/health: the container healthcheck and the CI compose smoke test.
 * Answers 200 once the config validates and the services are built, so a
 * dashboard started with a bad `.env` reports unhealthy instead of failing on
 * its first real request. It does not query Postgres or call the model.
 * A demo deployment has no services to build, so it answers `ok demo` without
 * touching them.
 */
export function GET(): Response {
  if (isDemoMode()) {
    return new Response('ok demo', { status: 200, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  }
  try {
    services.getServices();
    return new Response('ok', { status: 200, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  } catch (err) {
    // ConfigError messages name variables, never their values; still, keep them in the log only.
    console.error('[Health] Services unavailable:', err instanceof Error ? err.message : err);
    return new Response('unavailable', { status: 503, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  }
}
