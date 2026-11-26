import { createLazyServices, createServices, loadConfig } from '@plaintextops/adk/services';

/**
 * The dashboard's composition root: the one place the web app reads config and
 * builds its services (spec §5.1). Server actions and route handlers import
 * `services` from here instead of constructing stores or AI clients.
 *
 * Built lazily, on first use, because `next build` imports server modules
 * without the runtime environment; a bad config surfaces as a ConfigError on
 * the first request instead of failing the build.
 */
export const services = createLazyServices(() => createServices(loadConfig()));
