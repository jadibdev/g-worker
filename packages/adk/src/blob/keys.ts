/** Thrown for a key that is empty, absolute, or could escape the store's root. */
export class InvalidBlobKeyError extends Error {
  readonly key: string;

  constructor(key: string, reason: string) {
    super(`Invalid blob key ${JSON.stringify(key)}: ${reason}`);
    this.name = 'InvalidBlobKeyError';
    this.key = key;
  }
}

/**
 * Checks a blob key and returns its `/`-separated segments.
 *
 * Both drivers apply the same rules so a key that works on one works on the
 * other: relative, `/`-separated, no empty, `.` or `..` segments, and no
 * backslashes, drive letters or control characters. For `LocalBlobStore` this
 * is the path-traversal guard; for S3 it keeps the key space identical.
 */
export function validateKey(key: string): string[] {
  if (typeof key !== 'string' || key.length === 0) {
    throw new InvalidBlobKeyError(String(key), 'must be a non-empty string');
  }
  if (key.length > 1024) throw new InvalidBlobKeyError(key, 'is longer than 1024 characters');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(key)) throw new InvalidBlobKeyError(key, 'contains control characters');
  if (key.includes('\\')) throw new InvalidBlobKeyError(key, 'contains a backslash');
  if (key.startsWith('/')) throw new InvalidBlobKeyError(key, 'is an absolute path');
  if (/^[a-zA-Z]:/.test(key)) throw new InvalidBlobKeyError(key, 'starts with a drive letter');

  const segments = key.split('/');
  for (const segment of segments) {
    if (segment === '') throw new InvalidBlobKeyError(key, 'has an empty path segment');
    // Also `...` and longer: Windows strips trailing dots from path segments.
    if (/^\.+$/.test(segment)) throw new InvalidBlobKeyError(key, `has a "${segment}" segment`);
  }
  return segments;
}
