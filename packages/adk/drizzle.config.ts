import { defineConfig } from 'drizzle-kit';

// Used only by `npm run db:generate`, which diffs src/db/schema.ts against the
// last snapshot and writes a new SQL migration. No database connection needed.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
});
