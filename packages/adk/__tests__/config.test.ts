import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../src/config.ts';

/** Today's deployments: Postgres + GCS + Vertex; GCS and Vertex still configured by GCP variables. */
const legacyEnv = {
  DATABASE_URL: 'postgres://gworker:gworker@localhost:5432/gworker',
  TOKEN_ENCRYPTION_KEY: 'cd'.repeat(32),
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  GOOGLE_CLOUD_PROJECT: 'my-project',
  GMAIL_PUBSUB_TOPIC: 'projects/my-project/topics/gmail',
  WORKER_API_KEY: 'worker-key',
};

/** The spec §4 shape that P2–P4 move to. */
const ossEnv = {
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://gworker:gworker@localhost:5432/gworker',
  SESSION_SECRET: 'x'.repeat(32),
  TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32),
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  ALLOWED_EMAILS: 'You@Gmail.com, other@example.com',
  AI_PROVIDER: 'openai',
  AI_API_KEY: 'sk-test',
  AI_MODEL_FAST: 'fast-model',
  AI_MODEL_SMART: 'smart-model',
};

function captureError(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return err as ConfigError;
  }
  throw new Error('expected loadConfig to throw');
}

describe('loadConfig', () => {
  describe('valid environments', () => {
    it('accepts the current GCP variables and exposes them as legacyGcp', () => {
      const config = loadConfig(legacyEnv);

      expect(config.google).toEqual({ clientId: 'client-id', clientSecret: 'client-secret', redirectUri: undefined });
      expect(config.legacyGcp).toEqual({
        projectId: 'my-project',
        location: 'global',
        credentialsFile: undefined,
      });
      expect(config.sync.pubsubTopic).toBe('projects/my-project/topics/gmail');
      expect(config.worker.apiKey).toBe('worker-key');
    });

    it('applies the spec defaults', () => {
      const config = loadConfig(legacyEnv);

      expect(config.nodeEnv).toBe('development');
      expect(config.ai.provider).toBe('google');
      expect(config.blob).toEqual({ driver: 'local', localDir: './data/blobs' });
      expect(config.sync.intervalSeconds).toBe(60);
      expect(config.allowedEmails).toEqual([]);
    });

    it('accepts the spec §4 variables without any GCP ones', () => {
      const config = loadConfig(ossEnv);

      expect(config.legacyGcp).toBeUndefined();
      expect(config.databaseUrl).toBe(ossEnv.DATABASE_URL);
      expect(config.allowedEmails).toEqual(['you@gmail.com', 'other@example.com']);
      expect(config.ai).toEqual({
        provider: 'openai',
        apiKey: 'sk-test',
        baseUrl: undefined,
        models: { fast: 'fast-model', smart: 'smart-model', fallback: undefined },
      });
    });

    it('uses GOOGLE_CLOUD_LOCATION when set', () => {
      const config = loadConfig({ ...legacyEnv, GOOGLE_CLOUD_LOCATION: 'us-central1' });

      expect(config.legacyGcp?.location).toBe('us-central1');
    });

    it('builds the s3 blob config', () => {
      const config = loadConfig({
        ...ossEnv,
        BLOB_DRIVER: 's3',
        S3_BUCKET: 'bucket',
        S3_ACCESS_KEY_ID: 'id',
        S3_SECRET_ACCESS_KEY: 'secret',
      });

      expect(config.blob).toEqual({
        driver: 's3',
        s3: { endpoint: undefined, bucket: 'bucket', accessKeyId: 'id', secretAccessKey: 'secret', region: undefined },
      });
    });

    it('treats empty values (FOO= in a .env file) as unset', () => {
      const config = loadConfig({ ...legacyEnv, SYNC_INTERVAL_SECONDS: '', WORKER_API_KEY: '  ' });

      expect(config.sync.intervalSeconds).toBe(60);
      expect(config.worker.apiKey).toBeUndefined();
    });
  });

  describe('missing required variables', () => {
    it('reports a missing GOOGLE_CLIENT_SECRET', () => {
      const { GOOGLE_CLIENT_SECRET: _omit, ...env } = legacyEnv;
      const error = captureError(env);

      expect(error.issues).toEqual(['GOOGLE_CLIENT_SECRET: is required']);
    });

    it('requires DATABASE_URL and TOKEN_ENCRYPTION_KEY, even with GOOGLE_CLOUD_PROJECT', () => {
      const { DATABASE_URL: _db, TOKEN_ENCRYPTION_KEY: _key, ...env } = legacyEnv;
      const error = captureError(env);

      expect(error.issues).toEqual(['DATABASE_URL: is required', 'TOKEN_ENCRYPTION_KEY: is required']);
    });

    it('rejects a DATABASE_URL that is not a postgres URL', () => {
      const error = captureError({ ...legacyEnv, DATABASE_URL: 'mysql://localhost/db' });

      expect(error.issues).toEqual(['DATABASE_URL: must be a postgres:// URL']);
    });

    it('requires AI_API_KEY once GOOGLE_CLOUD_PROJECT is gone', () => {
      const { GOOGLE_CLOUD_PROJECT: _omit, ...env } = legacyEnv;
      const error = captureError(env);

      expect(error.issues).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^AI_API_KEY: is required/),
          'AI_MODEL_FAST: is required when AI_API_KEY is used',
          'AI_MODEL_SMART: is required when AI_API_KEY is used',
        ]),
      );
    });

    it('requires the S3 credentials when BLOB_DRIVER=s3', () => {
      const error = captureError({ ...ossEnv, BLOB_DRIVER: 's3', S3_BUCKET: 'bucket' });

      expect(error.issues).toEqual([
        'S3_ACCESS_KEY_ID: is required when BLOB_DRIVER=s3',
        'S3_SECRET_ACCESS_KEY: is required when BLOB_DRIVER=s3',
      ]);
    });

    it('requires AI_BASE_URL for openai-compatible providers', () => {
      const error = captureError({ ...ossEnv, AI_PROVIDER: 'openai-compatible' });

      expect(error.issues).toEqual(['AI_BASE_URL: is required when AI_PROVIDER=openai-compatible']);
    });
  });

  describe('aggregated error message', () => {
    it('lists every problem in one readable error instead of stopping at the first', () => {
      const error = captureError({
        GOOGLE_CLIENT_ID: 'client-id',
        APP_URL: 'not a url',
        TOKEN_ENCRYPTION_KEY: 'too-short',
        SYNC_INTERVAL_SECONDS: '-5',
        BLOB_DRIVER: 'ftp',
        ALLOWED_EMAILS: 'you@gmail.com,not-an-email',
        AI_PROVIDER: 'openai',
        AI_API_KEY: 'sk-test',
        AI_MODEL_FAST: 'fast',
        AI_MODEL_SMART: 'smart',
      });

      expect(error.message.split('\n')).toEqual([
        'Invalid configuration (7 problems):',
        '  - APP_URL: must be a URL, e.g. http://localhost:3000',
        '  - DATABASE_URL: is required',
        '  - TOKEN_ENCRYPTION_KEY: must be 32 bytes as 64 hex characters',
        '  - GOOGLE_CLIENT_SECRET: is required',
        '  - ALLOWED_EMAILS.1: must be a comma-separated list of email addresses',
        '  - BLOB_DRIVER: must be local or s3',
        '  - SYNC_INTERVAL_SECONDS: must be greater than 0',
      ]);
      expect(error.issues).toHaveLength(7);
    });

    it('uses the singular for a single problem', () => {
      const { GOOGLE_CLIENT_ID: _omit, ...env } = legacyEnv;

      expect(() => loadConfig(env)).toThrow('Invalid configuration (1 problem):\n  - GOOGLE_CLIENT_ID: is required');
    });

    it('never echoes secret values in the message', () => {
      const error = captureError({ ...ossEnv, GOOGLE_CLIENT_ID: '', TOKEN_ENCRYPTION_KEY: 'super-secret-value' });

      expect(error.message).not.toContain('super-secret-value');
      expect(error.message).not.toContain('sk-test');
    });
  });
});
