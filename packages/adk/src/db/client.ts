import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.ts';

export type Db = PostgresJsDatabase<typeof schema>;

export interface DbHandle {
  db: Db;
  /** The underlying postgres.js client, for raw SQL and `end()`. */
  sql: postgres.Sql;
  close(): Promise<void>;
}

/**
 * Opens a connection pool. Works the same against docker Postgres, Supabase
 * and Neon: each is just a `postgres://` URL.
 */
export function createDb(databaseUrl: string, options: { max?: number } = {}): DbHandle {
  const sql = postgres(databaseUrl, {
    max: options.max ?? 10,
    onnotice: () => {},
  });
  const db = drizzle(sql, { schema });
  return { db, sql, close: () => sql.end({ timeout: 5 }) };
}
