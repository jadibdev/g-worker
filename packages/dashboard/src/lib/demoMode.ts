/**
 * Demo mode (spec §7): the public demo is this dashboard built with
 * `DEMO_MODE=1`. Its data lives in the visitor's browser (`DemoDataSource`),
 * and the server must never reach Gmail, a database or a model, whatever the
 * visitor sends it.
 *
 * Two signals, and either one turns demo mode on (fail closed):
 * - `NEXT_PUBLIC_DEMO_MODE`, which `next.config.ts` sets from `DEMO_MODE` at
 *   build time and Next inlines into both the browser and the server bundles;
 * - `DEMO_MODE` read on the server at run time, for a build started without it.
 *
 * Both reads are spelled out in full so Next can inline them.
 */
export function isDemoMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === '1' || process.env.DEMO_MODE === '1';
}

/** What every server entry point throws or answers in demo mode. */
export class DemoModeError extends Error {
  constructor(what: string) {
    super(`Demo mode: ${what} is disabled. This demo has no Gmail, database or model behind it.`);
    this.name = 'DemoModeError';
  }
}

/** First line of every server action and server-only entry point. */
export function assertNotDemo(what: string): void {
  if (isDemoMode()) throw new DemoModeError(what);
}
