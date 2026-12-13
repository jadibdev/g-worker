import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(() => ({ fake: 'config' })),
  createServices: vi.fn((config: unknown) => ({ config, store: { ping: () => 'pong' }, cabinet: {}, ai: {} })),
}));

// The real createLazyServices, with the two functions that read env and connect replaced by spies.
vi.mock('@plaintextops/adk/services', async () => {
  const { createLazyServices } = await import('../../adk/src/container.ts');
  return { createLazyServices, createServices: mocks.createServices, loadConfig: mocks.loadConfig };
});

import { isDemoMode } from '../src/lib/demoMode';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  mocks.loadConfig.mockClear();
  mocks.createServices.mockClear();
});

/** Reads one property of a lazy service, which is what builds the services. */
const read = (service: object, prop: string) => (service as Record<string, unknown>)[prop];

/** A fresh `services` (it caches what it builds), with the DemoModeError class of the same module graph. */
const freshServices = async () => ({
  services: (await import('../src/lib/services')).services,
  DemoModeError: (await import('../src/lib/demoMode')).DemoModeError,
});

describe('isDemoMode', () => {
  it.each([
    [{ DEMO_MODE: '1' }, true],
    [{ NEXT_PUBLIC_DEMO_MODE: '1' }, true],
    [{ DEMO_MODE: '1', NEXT_PUBLIC_DEMO_MODE: '0' }, true],
    [{ DEMO_MODE: '0', NEXT_PUBLIC_DEMO_MODE: '0' }, false],
    [{ DEMO_MODE: 'true' }, false],
    [{}, false],
  ])('%j -> %s (either signal turns it on)', (env, expected) => {
    vi.stubEnv('DEMO_MODE', '');
    vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', '');
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    expect(isDemoMode()).toBe(expected);
  });
});

describe('services in demo mode', () => {
  it('refuses to build config, store, Cabinet or AI client, and builds them as before otherwise', async () => {
    vi.stubEnv('DEMO_MODE', '1');
    const { services, DemoModeError } = await freshServices();
    expect(() => services.config).toThrow(DemoModeError);
    expect(() => read(services.store, 'ping')).toThrow(DemoModeError);
    expect(() => read(services.cabinet, 'anything')).toThrow(DemoModeError);
    expect(() => read(services.ai, 'triageEmail')).toThrow(/^Demo mode: building the server services \(database, Cabinet and model\) is disabled/);
    expect(mocks.loadConfig).not.toHaveBeenCalled();
    expect(mocks.createServices).not.toHaveBeenCalled();

    vi.stubEnv('DEMO_MODE', '');
    const { services: normal } = await freshServices();
    expect((read(normal.store, 'ping') as () => string)()).toBe('pong');
    expect(mocks.createServices).toHaveBeenCalledWith({ fake: 'config' });
  });
});
