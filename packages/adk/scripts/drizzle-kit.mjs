// Runs drizzle-kit so that its `drizzle-orm` imports resolve to this package's
// copy. npm places drizzle-orm under packages/adk/node_modules but drizzle-kit
// at the repo root, and drizzle-kit's own `import('drizzle-orm/version')`
// check would otherwise fail with "Please install latest version of drizzle-orm".
// Usage: node scripts/drizzle-kit.mjs <drizzle-kit args>
import { createRequire, register } from 'node:module';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ownPackageJson = new URL('../package.json', import.meta.url).href;

// drizzle-kit loads drizzle-orm both with require() (CJS: NODE_PATH fallback)…
const require = createRequire(import.meta.url);
const Module = require('node:module');
process.env.NODE_PATH = [fileURLToPath(new URL('../node_modules', import.meta.url)), process.env.NODE_PATH]
  .filter(Boolean)
  .join(delimiter);
Module._initPaths();

// …and with import() (ESM: a resolve hook).

register(
  'data:text/javascript,' +
    encodeURIComponent(`
      export async function resolve(specifier, context, next) {
        if (specifier === 'drizzle-orm' || specifier.startsWith('drizzle-orm/')) {
          return next(specifier, { ...context, parentURL: ${JSON.stringify(ownPackageJson)} });
        }
        return next(specifier, context);
      }`),
);

// bin.cjs is not in drizzle-kit's `exports` map, so find it by path.
const searchDirs = require.resolve.paths('drizzle-kit') ?? [];
const bin = searchDirs.map((dir) => join(dir, 'drizzle-kit', 'bin.cjs')).find((file) => existsSync(file));
if (!bin) throw new Error('drizzle-kit is not installed; run npm install');
await import(pathToFileURL(bin).href);
