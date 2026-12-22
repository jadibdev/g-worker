import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../src', import.meta.url));

const files = (fs.readdirSync(SRC, { recursive: true }) as string[])
  .map(f => f.replaceAll('\\', '/'))
  .filter(f => /\.(ts|tsx|js|jsx|mjs)$/.test(f));

/** Static, side-effect, dynamic and `require` imports, and re-exports. */
function importsOf(file: string): string[] {
  const code = fs.readFileSync(path.join(SRC, file), 'utf8');
  return [...code.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*(['"`])([^'"`]+)\1/g)].map(m => m[2]);
}

/** The specifier as a path under src/, without its extension. */
function resolve(file: string, specifier: string): string {
  const target = specifier.startsWith('@/')
    ? specifier.slice(2)
    : specifier.startsWith('.')
      ? path.posix.join(path.posix.dirname(file), specifier)
      : specifier;
  return target.replace(/\.(ts|tsx|js)$/, '');
}

describe('data source seam', () => {
  it('only ServerDataSource imports the server actions', () => {
    const importers = files.filter(file =>
      importsOf(file).some(spec => ['app/actions', 'app/cabinetActions'].includes(resolve(file, spec))),
    );
    expect(importers).toEqual(['data/serverDataSource.ts']);
  });

  it.each(['data/serverDataSource', 'data/demoDataSource'])('only DashboardDataRoot chooses the source (%s)', target => {
    const importers = files.filter(file => importsOf(file).some(spec => resolve(file, spec) === target));
    expect(importers).toEqual(['data/DashboardDataRoot.tsx']);
  });

  it('the demo source depends on nothing outside the browser', () => {
    expect(new Set(importsOf('data/demoDataSource.ts'))).toEqual(new Set(['./demoFixtures', './types', '../lib/businessContext']));
    expect(importsOf('lib/businessContext.ts')).toEqual(['../data/types']);
    expect(importsOf('data/demoFixtures.ts')).toEqual(['./types']);
  });

  it('the interface and the feed depend on nothing outside the browser', () => {
    expect(importsOf('data/types.ts')).toEqual([]);
    expect(new Set(importsOf('data/dashboardFeed.ts'))).toEqual(new Set(['./types']));
  });
});
