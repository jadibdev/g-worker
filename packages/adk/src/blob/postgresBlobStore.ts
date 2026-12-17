import type postgres from 'postgres';
import type { BlobInfo, BlobStore } from '../types/blob.ts';
import { validateKey } from './keys.ts';

export interface BlobLimits {
  fileBytes: number;
  /** Per account: the first segment of a key is the user id. */
  accountBytes: number;
  /** The whole instance, so uploads can't fill the database everything else lives in. */
  totalBytes: number;
}

const MB = 1024 * 1024;

/**
 * The hosted trial's caps (`ENFORCE_EMAIL_ALLOWANCE`). 4 MB because a Vercel
 * function takes at most a 4.5 MB request body, multipart framing included
 * (https://vercel.com/docs/functions/limitations). 500 MB is half of Neon
 * Free's 1 GB per project (https://neon.com/docs/introduction/plans).
 */
export const HOSTED_BLOB_LIMITS: BlobLimits = { fileBytes: 4 * MB, accountBytes: 25 * MB, totalBytes: 500 * MB };

/** A put refused by `BlobLimits`. The message is fit to show the user. */
export class BlobLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlobLimitError';
  }
}

/** Blobs in the `blobs` table of the app's own database: no second service to set up. */
export class PostgresBlobStore implements BlobStore {
  private readonly sql: postgres.Sql;
  readonly limits?: BlobLimits;

  constructor(sql: postgres.Sql, limits?: BlobLimits) {
    this.sql = sql;
    this.limits = limits;
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    const [account] = validateKey(key);
    const { limits } = this;
    if (limits && data.length > limits.fileBytes) {
      throw new BlobLimitError(`This file is too large. The limit is ${limits.fileBytes / MB} MB per file.`);
    }
    await this.sql.begin(async (tx) => {
      if (limits) {
        // One writer at a time, so two uploads can't both take the last of the room.
        await tx`SELECT pg_advisory_xact_lock(hashtext('gworker.blobs'))`;
        const [used] = await tx`
          SELECT coalesce(sum(octet_length(data)) FILTER (WHERE starts_with(key, ${`${account}/`})), 0)::float8 AS account,
                 coalesce(sum(octet_length(data)), 0)::float8 AS total
          FROM blobs WHERE key <> ${key}`;
        if (used!.account + data.length > limits.accountBytes) {
          throw new BlobLimitError(`Your ${limits.accountBytes / MB} MB of file storage is full. Remove a file to make room.`);
        }
        if (used!.total + data.length > limits.totalBytes) {
          throw new BlobLimitError("G-worker's file storage is full right now.");
        }
      }
      await tx`
        INSERT INTO blobs (key, content_type, data)
        VALUES (${key}, ${contentType || 'application/octet-stream'}, ${data})
        ON CONFLICT (key) DO UPDATE SET content_type = excluded.content_type, data = excluded.data`;
    });
  }

  async get(key: string): Promise<Buffer | null> {
    validateKey(key);
    const [row] = await this.sql`SELECT data FROM blobs WHERE key = ${key}`;
    return row ? (row.data as Buffer) : null;
  }

  async head(key: string): Promise<BlobInfo | null> {
    validateKey(key);
    const [row] = await this.sql`SELECT content_type, octet_length(data) AS size FROM blobs WHERE key = ${key}`;
    return row ? { contentType: row.content_type as string, size: row.size as number } : null;
  }

  async exists(key: string): Promise<boolean> {
    return (await this.head(key)) !== null;
  }

  /** Deleting a key that does not exist is not an error. */
  async delete(key: string): Promise<void> {
    validateKey(key);
    await this.sql`DELETE FROM blobs WHERE key = ${key}`;
  }

  async deletePrefix(prefix: string): Promise<void> {
    validateKey(prefix);
    await this.sql`DELETE FROM blobs WHERE starts_with(key, ${`${prefix}/`})`;
  }
}
