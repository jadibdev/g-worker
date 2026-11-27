/**
 * Applies the generated migrations in ./migrations. Kept apart from client.ts
 * so the dashboard bundle never pulls in the migrator or the migrations path.
 *
 * CLI: `npm run db:migrate -w @plaintextops/adk` (reads DATABASE_URL).
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createDb, type Db } from './client.ts';

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  const handle = createDb(url, { max: 1 });
  try {
    await runMigrations(handle.db);
    console.log('Migrations applied.');
  } finally {
    await handle.close();
  }
}
