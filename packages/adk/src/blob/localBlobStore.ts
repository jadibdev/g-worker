import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BlobInfo, BlobStore } from '../types/blob.ts';
import { InvalidBlobKeyError, validateKey } from './keys.ts';

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/**
 * Blobs on local disk (docker-compose, single-host installs).
 *
 * Layout under `root`:
 *   objects/<key>        the bytes
 *   meta/<key>.json      `{ contentType }`, kept apart so no key can collide with it
 *   tmp/                 in-flight writes; renamed into place so readers never see a partial file
 */
export class LocalBlobStore implements BlobStore {
  readonly root: string;
  private readonly objectsDir: string;
  private readonly metaDir: string;
  private readonly tmpDir: string;

  constructor(root: string) {
    this.root = path.resolve(root);
    this.objectsDir = path.join(this.root, 'objects');
    this.metaDir = path.join(this.root, 'meta');
    this.tmpDir = path.join(this.root, 'tmp');
  }

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    const file = this.objectPath(key);
    const meta = this.metaPath(key);
    await this.writeAtomic(file, data);
    await this.writeAtomic(meta, JSON.stringify({ contentType: contentType || DEFAULT_CONTENT_TYPE }));
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.objectPath(key));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  async head(key: string): Promise<BlobInfo | null> {
    const file = this.objectPath(key);
    let size: number;
    try {
      const s = await stat(file);
      if (!s.isFile()) return null;
      size = s.size;
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }

    let contentType = DEFAULT_CONTENT_TYPE;
    try {
      const meta = JSON.parse(await readFile(this.metaPath(key), 'utf8')) as { contentType?: unknown };
      if (typeof meta.contentType === 'string' && meta.contentType) contentType = meta.contentType;
    } catch (err) {
      if (!isMissing(err) && !(err instanceof SyntaxError)) throw err;
    }
    return { contentType, size };
  }

  async exists(key: string): Promise<boolean> {
    return (await this.head(key)) !== null;
  }

  /** Deleting a key that does not exist is not an error (S3 semantics). */
  async delete(key: string): Promise<void> {
    const file = this.objectPath(key);
    const meta = this.metaPath(key);
    try {
      const s = await stat(file);
      // `rm` would happily remove a whole directory: a key is only ever a file.
      if (s.isFile()) await rm(file, { force: true });
    } catch (err) {
      if (!isMissing(err)) throw err;
    }
    await rm(meta, { force: true });
  }

  async deletePrefix(prefix: string): Promise<void> {
    for (const base of [this.objectsDir, this.metaDir]) {
      await rm(this.resolveInside(base, prefix, ''), { recursive: true, force: true });
    }
  }

  private objectPath(key: string): string {
    return this.resolveInside(this.objectsDir, key, '');
  }

  private metaPath(key: string): string {
    return this.resolveInside(this.metaDir, key, '.json');
  }

  /** Maps a key to a path under `base`, refusing anything that would land outside it. */
  private resolveInside(base: string, key: string, suffix: string): string {
    const segments = validateKey(key);
    if (process.platform === 'win32') {
      for (const segment of segments) {
        // `a:b` opens an NTFS alternate data stream; trailing dots and spaces are silently stripped.
        if (/[:*?"<>|]/.test(segment) || /[. ]$/.test(segment)) {
          throw new InvalidBlobKeyError(key, 'is not a valid file name on Windows');
        }
      }
    }
    const resolved = path.resolve(base, ...segments) + suffix;
    const rel = path.relative(base, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new InvalidBlobKeyError(key, 'resolves outside the store root');
    }
    return resolved;
  }

  private async writeAtomic(target: string, data: Buffer | string): Promise<void> {
    await mkdir(this.tmpDir, { recursive: true });
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = path.join(this.tmpDir, `${randomUUID()}.tmp`);
    try {
      await writeFile(tmp, data);
      await renameWithRetry(tmp, target);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }
}

/**
 * On Windows, renaming onto a file that another write is renaming onto (or that
 * a reader has open) fails with EPERM/EACCES/EBUSY for a moment. Retry briefly,
 * as graceful-fs does. POSIX rename replaces atomically and never hits this.
 */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const transient = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      if (process.platform !== 'win32' || !transient || attempt >= 20) throw err;
      await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
    }
  }
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  // ENOTDIR: a path segment is a file; EISDIR: the key names a "directory" of other keys.
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR';
}
