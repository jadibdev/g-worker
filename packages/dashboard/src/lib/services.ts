import { createLazyServices, createServices, loadConfig } from '@plaintextops/adk/services';
import { assertNotDemo } from './demoMode';

/**
 * The dashboard's composition root: the one place the web app reads config and
 * builds its services (spec §5.1). Server actions and route handlers import
 * `services` from here instead of constructing stores or AI clients.
 *
 * Built lazily, on first use, because `next build` imports server modules
 * without the runtime environment; a bad config surfaces as a ConfigError on
 * the first request instead of failing the build.
 *
 * In demo mode it refuses to build at all: config, the store (Postgres), the
 * Cabinet and the AI client are all behind this one factory, so no server code
 * path can reach a database or a model in a demo deployment.
 */
export const services = createLazyServices(() => {
  assertNotDemo('building the server services (database, Cabinet and model)');
  return createServices(loadConfig());
});
