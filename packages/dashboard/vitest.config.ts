import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Same alias as tsconfig `paths`, so tests can import modules that use `@/…`.
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
});
