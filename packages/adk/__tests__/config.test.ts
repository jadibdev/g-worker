import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../src/config.ts';

/** A minimal valid env relying on the defaults (Gemini provider, local blobs). */
const baseEnv = {
  APP_URL: 'http://localhost:3000',
  SESSION_SECRET: 's'.repeat(32),
  ALLOWED_EMAILS: 'owner@example.com',
  DATABASE_URL: 'postgres://gworker:gworker@localhost:5432/gworker',
  TOKEN_ENCRYPTION_KEY: 'cd'.repeat(32),
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  AI_API_KEY: 'gemini-key',
  AI_MODEL_FAST: 'gemini-flash',
  AI_MODEL_SMART: 'gemini-pro',
  GMAIL_PUBSUB_TOPIC: 'projects/my-project/topics/gmail',
  PUBSUB_PUSH_SA_EMAIL: 'push@my-project.iam.gserviceaccount.com',
  WEBHOOK_AUDIENCE: 'https://worker.example.com/webhook',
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
    it('accepts a minimal env', () => {
      const config = loadConfig(baseEnv);

      expect(config.google).toEqual({
        clientId: 'client-id',
        clientSecret: 'client-secret',
        redirectUri: 'http://localhost:3000/api/auth/callback',
      });
      expect(config.appUrl).toBe('http://localhost:3000');
      expect(config.sessionSecret).toBe('s'.repeat(32));
      expect(config.sync.pubsubTopic).toBe('projects/my-project/topics/gmail');
      expect(config.worker.apiKey).toBe('worker-key');
    });

    it('applies the spec defaults', () => {
      const config = loadConfig(baseEnv);

      expect(config.nodeEnv).toBe('development');
      expect(config.ai.provider).toBe('google');
      expect(config.blob).toEqual({ driver: 'local', localDir: './data/blobs' });
      expect(config.sync.intervalSeconds).toBe(60);
      expect(config.allowedEmails).toEqual(['owner@example.com']);
    });

    it('accepts the spec §4 variables without any GCP ones', () => {
      const config = loadConfig(ossEnv);

      expect(config.databaseUrl).toBe(ossEnv.DATABASE_URL);
      expect(config.allowedEmails).toEqual(['you@gmail.com', 'other@example.com']);
      expect(config.ai).toEqual({
        provider: 'openai',
        apiKey: 'sk-test',
        baseUrl: undefined,
        models: { fast: 'fast-model', smart: 'smart-model', fallback: undefined },
      });
    });

    it('ignores the removed GCP variables', () => {
      const config = loadConfig({
        ...baseEnv,
        GOOGLE_CLOUD_PROJECT: 'my-project',
        GOOGLE_CLOUD_LOCATION: 'us-central1',
        GOOGLE_APPLICATION_CREDENTIALS: '/keys/sa.json',
      });

      expect(config).not.toHaveProperty('legacyGcp');
      expect(config.ai).toEqual({
        provider: 'google',
        apiKey: 'gemini-key',
        baseUrl: undefined,
        models: { fast: 'gemini-flash', smart: 'gemini-pro', fallback: undefined },
      });
    });

    it('accepts openai-compatible (e.g. Ollama) without an API key', () => {
      const { AI_API_KEY: _omit, ...env } = ossEnv;
      const config = loadConfig({
        ...env,
        AI_PROVIDER: 'openai-compatible',
        AI_BASE_URL: 'http://localhost:11434/v1',
        AI_MODEL_FALLBACK: 'llama3.2',
      });

      expect(config.ai).toEqual({
        provider: 'openai-compatible',
        apiKey: undefined,
        baseUrl: 'http://localhost:11434/v1',
        models: { fast: 'fast-model', smart: 'smart-model', fallback: 'llama3.2' },
      });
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

    it('accepts BLOB_DRIVER=postgres with nothing else to set', () => {
      expect(loadConfig({ ...ossEnv, BLOB_DRIVER: 'postgres' }).blob).toEqual({ driver: 'postgres' });
    });

    it('derives the OAuth redirect from APP_URL, ignoring a trailing slash', () => {
      const config = loadConfig({ ...baseEnv, APP_URL: 'https://gworker.example.com/' });

      expect(config.appUrl).toBe('https://gworker.example.com');
      expect(config.google.redirectUri).toBe('https://gworker.example.com/api/auth/callback');
    });

    it('ignores the removed GOOGLE_REDIRECT_URI', () => {
      const config = loadConfig({ ...baseEnv, GOOGLE_REDIRECT_URI: 'https://elsewhere.example.com/cb' });

      expect(config.google.redirectUri).toBe('http://localhost:3000/api/auth/callback');
    });

    it('treats empty values (FOO= in a .env file) as unset', () => {
      const config = loadConfig({ ...baseEnv, SYNC_INTERVAL_SECONDS: '', WORKER_API_KEY: '  ' });

      expect(config.sync.intervalSeconds).toBe(60);
      expect(config.worker.apiKey).toBeUndefined();
    });
  });

  describe('onboarding on demand', () => {
    it('is on only on Vercel with no worker to hand the scan to', () => {
      const bare = { ...ossEnv, WORKER_URL: '' };
      expect(loadConfig(bare).onboardOnDemand).toBe(false);
      expect(loadConfig({ ...bare, VERCEL: '1' }).onboardOnDemand).toBe(true);
      expect(loadConfig({ ...bare, VERCEL: '1', WORKER_URL: 'http://worker:8080' }).onboardOnDemand).toBe(false);
    });
  });

  describe('email allowance', () => {
    it('is not enforced unless ENFORCE_EMAIL_ALLOWANCE is on (self-hosted default)', () => {
      expect(loadConfig(ossEnv).allowance.enforce).toBe(false);
      expect(loadConfig({ ...ossEnv, ENFORCE_EMAIL_ALLOWANCE: '0' }).allowance.enforce).toBe(false);
      expect(loadConfig({ ...ossEnv, ENFORCE_EMAIL_ALLOWANCE: '1' }).allowance.enforce).toBe(true);
      expect(loadConfig({ ...ossEnv, ENFORCE_EMAIL_ALLOWANCE: 'true' }).allowance.enforce).toBe(true);
    });

    it('rejects other values', () => {
      expect(captureError({ ...ossEnv, ENFORCE_EMAIL_ALLOWANCE: 'yes' }).issues).toEqual([
        'ENFORCE_EMAIL_ALLOWANCE: must be 1, 0, true or false',
      ]);
    });
  });

  describe('open sign-up (hosted)', () => {
    const { ALLOWED_EMAILS: _a, ...noList } = ossEnv;
    const hosted = { ...noList, OPEN_SIGNUP: '1', ENFORCE_EMAIL_ALLOWANCE: '1', USAGE_FINGERPRINT_KEY: 'f'.repeat(32) };

    it('is off by default, and then ALLOWED_EMAILS is still required', () => {
      expect(loadConfig(ossEnv).openSignup).toBe(false);
      expect(captureError(noList).issues).toEqual([
        'ALLOWED_EMAILS: is required: the comma-separated emails allowed to connect to this instance',
      ]);
    });

    it('needs no ALLOWED_EMAILS when on, and reports it', () => {
      expect(loadConfig(hosted)).toMatchObject({ openSignup: true, allowedEmails: [] });
      expect(loadConfig({ ...hosted, OPEN_SIGNUP: 'true' }).openSignup).toBe(true);
    });

    it('needs a fingerprint key of 32+ characters', () => {
      const { USAGE_FINGERPRINT_KEY: _k, ...noKey } = hosted;
      expect(captureError(noKey).issues).toEqual([expect.stringMatching(/^USAGE_FINGERPRINT_KEY: is required/)]);
      expect(captureError({ ...hosted, USAGE_FINGERPRINT_KEY: 'short' }).issues).toEqual([
        'USAGE_FINGERPRINT_KEY: must be at least 32 characters',
      ]);
      expect(loadConfig(hosted).usageFingerprintKey).toBe('f'.repeat(32));
    });

    it('refuses to start without the allowance, so every account is capped', () => {
      expect(captureError({ ...hosted, ENFORCE_EMAIL_ALLOWANCE: '0' }).issues).toEqual([
        'ENFORCE_EMAIL_ALLOWANCE: must be on when OPEN_SIGNUP is on (open sign-up without limits would spend your model key without bound)',
      ]);
    });

    it('rejects other values', () => {
      expect(captureError({ ...ossEnv, OPEN_SIGNUP: 'yes' }).issues).toEqual(['OPEN_SIGNUP: must be 1, 0, true or false']);
    });
  });

  describe('missing required variables', () => {
    it('requires APP_URL, SESSION_SECRET and ALLOWED_EMAILS', () => {
      const { APP_URL: _u, SESSION_SECRET: _s, ALLOWED_EMAILS: _a, ...env } = baseEnv;
      const error = captureError(env);

      expect(error.issues).toEqual([
        'APP_URL: is required',
        'SESSION_SECRET: is required (32+ random characters)',
        'ALLOWED_EMAILS: is required: the comma-separated emails allowed to connect to this instance',
      ]);
    });

    it('treats an empty ALLOWED_EMAILS (or one of only commas) as missing', () => {
      expect(captureError({ ...baseEnv, ALLOWED_EMAILS: '' }).issues).toEqual([
        'ALLOWED_EMAILS: is required: the comma-separated emails allowed to connect to this instance',
      ]);
      expect(captureError({ ...baseEnv, ALLOWED_EMAILS: ' , ,' }).issues).toEqual([
        'ALLOWED_EMAILS: must list at least one email address',
      ]);
    });

    it('rejects a SESSION_SECRET shorter than 32 characters', () => {
      const error = captureError({ ...baseEnv, SESSION_SECRET: 'short' });

      expect(error.issues).toEqual(['SESSION_SECRET: must be at least 32 characters']);
    });

    it('reports a missing GOOGLE_CLIENT_SECRET', () => {
      const { GOOGLE_CLIENT_SECRET: _omit, ...env } = baseEnv;
      const error = captureError(env);

      expect(error.issues).toEqual(['GOOGLE_CLIENT_SECRET: is required']);
    });

    it('requires DATABASE_URL and TOKEN_ENCRYPTION_KEY', () => {
      const { DATABASE_URL: _db, TOKEN_ENCRYPTION_KEY: _key, ...env } = baseEnv;
      const error = captureError(env);

      expect(error.issues).toEqual(['DATABASE_URL: is required', 'TOKEN_ENCRYPTION_KEY: is required']);
    });

    it('rejects a DATABASE_URL that is not a postgres URL', () => {
      const error = captureError({ ...baseEnv, DATABASE_URL: 'mysql://localhost/db' });

      expect(error.issues).toEqual(['DATABASE_URL: must be a postgres:// URL']);
    });

    it('requires AI_API_KEY and both model tiers, even with GOOGLE_CLOUD_PROJECT set (no Vertex fallback)', () => {
      const { AI_API_KEY: _k, AI_MODEL_FAST: _f, AI_MODEL_SMART: _s, ...env } = baseEnv;
      const error = captureError({ ...env, GOOGLE_CLOUD_PROJECT: 'my-project' });

      expect(error.issues).toEqual([
        'AI_API_KEY: is required (except when AI_PROVIDER=openai-compatible)',
        'AI_MODEL_FAST: is required',
        'AI_MODEL_SMART: is required',
      ]);
    });

    it('requires the S3 credentials when BLOB_DRIVER=s3', () => {
      const error = captureError({ ...ossEnv, BLOB_DRIVER: 's3', S3_BUCKET: 'bucket' });

      expect(error.issues).toEqual([
        'S3_ACCESS_KEY_ID: is required when BLOB_DRIVER=s3',
        'S3_SECRET_ACCESS_KEY: is required when BLOB_DRIVER=s3',
      ]);
    });

    it('requires PUBSUB_PUSH_SA_EMAIL and WEBHOOK_AUDIENCE when GMAIL_PUBSUB_TOPIC is set', () => {
      const error = captureError({ ...ossEnv, GMAIL_PUBSUB_TOPIC: 'projects/p/topics/gmail' });

      expect(error.issues).toEqual([
        'PUBSUB_PUSH_SA_EMAIL: is required when GMAIL_PUBSUB_TOPIC is set',
        'WEBHOOK_AUDIENCE: is required when GMAIL_PUBSUB_TOPIC is set',
      ]);
    });

    it('needs neither push variable in poll-only mode (no GMAIL_PUBSUB_TOPIC)', () => {
      const config = loadConfig(ossEnv);

      expect(config.sync).toEqual({
        intervalSeconds: 60,
        pubsubTopic: undefined,
        pubsubPushServiceAccount: undefined,
        webhookAudience: undefined,
      });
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
        'Invalid configuration (8 problems):',
        '  - APP_URL: must be a URL, e.g. http://localhost:3000',
        '  - DATABASE_URL: is required',
        '  - SESSION_SECRET: is required (32+ random characters)',
        '  - TOKEN_ENCRYPTION_KEY: must be 32 bytes as 64 hex characters',
        '  - GOOGLE_CLIENT_SECRET: is required',
        '  - ALLOWED_EMAILS.1: must be a comma-separated list of email addresses',
        '  - BLOB_DRIVER: must be local, s3 or postgres',
        '  - SYNC_INTERVAL_SECONDS: must be greater than 0',
      ]);
      expect(error.issues).toHaveLength(8);
    });

    it('uses the singular for a single problem', () => {
      const { GOOGLE_CLIENT_ID: _omit, ...env } = baseEnv;

      expect(() => loadConfig(env)).toThrow('Invalid configuration (1 problem):\n  - GOOGLE_CLIENT_ID: is required');
    });

    it('never echoes secret values in the message', () => {
      const error = captureError({ ...ossEnv, GOOGLE_CLIENT_ID: '', TOKEN_ENCRYPTION_KEY: 'super-secret-value' });

      expect(error.message).not.toContain('super-secret-value');
      expect(error.message).not.toContain('sk-test');
    });
  });
});
