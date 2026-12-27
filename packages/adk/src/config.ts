import { z } from 'zod';

/**
 * Configuration loader (spec §4). Both the dashboard and the worker call
 * `loadConfig()` once at startup and pass the result to `createServices`.
 *
 * TRANSITION (P1): the schema accepted GCP variables alongside the
 * spec §4 ones while the backends were swapped out. Rules that the
 * spec makes strict but today's deployments can't meet yet are relaxed and
 * marked `TODO(P5..P6)`. Each later PR tightens its own part:
 *   - P2 (done): DATABASE_URL and TOKEN_ENCRYPTION_KEY required; Firestore gone.
 *   - P3 (done): Cabinet on BLOB_DRIVER; GCS gone.
 *   - P4 (done): AI_API_KEY (except openai-compatible) + AI_MODEL_FAST/SMART required; Vertex gone.
 *   - P5 (done): PUBSUB_PUSH_SA_EMAIL + WEBHOOK_AUDIENCE required when GMAIL_PUBSUB_TOPIC is set.
 *   - P6 (done): APP_URL, SESSION_SECRET (32+ characters) and ALLOWED_EMAILS required;
 *     the OAuth redirect URI is derived from APP_URL (GOOGLE_REDIRECT_URI removed).
 */

export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(
      `Invalid configuration (${issues.length} problem${issues.length === 1 ? '' : 's'}):\n` +
        issues.map((i) => `  - ${i}`).join('\n'),
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

const requiredString = z.string({ error: 'is required' }).min(1, { error: 'is required' });
/** 'is required' when the variable is unset, `message` when it is set but invalid. */
const requiredOr = (message: string) => (issue: { input?: unknown }) =>
  issue.input === undefined ? 'is required' : message;
const optionalString = z.string().optional();

/** Comma-separated, trimmed, lowercased; at least one address. */
const emailList = z
  .string({ error: 'is required: the comma-separated emails allowed to connect to this instance' })
  .transform((v) => v.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean))
  .pipe(
    z
      .array(z.email({ error: 'must be a comma-separated list of email addresses' }))
      .min(1, { error: 'must list at least one email address' }),
  );

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number({ error: 'must be a number' }).int().positive().optional(),

  // --- Required (spec §4) ---
  APP_URL: z.url({ error: requiredOr('must be a URL, e.g. http://localhost:3000') }),
  DATABASE_URL: z
    .string({ error: 'is required' })
    .regex(/^postgres(ql)?:\/\//, { error: 'must be a postgres:// URL' }),
  SESSION_SECRET: z
    .string({ error: 'is required (32+ random characters)' })
    .min(32, { error: 'must be at least 32 characters' }),
  TOKEN_ENCRYPTION_KEY: z
    .string({ error: 'is required' })
    .regex(/^[0-9a-fA-F]{64}$/, { error: 'must be 32 bytes as 64 hex characters' }),
  GOOGLE_CLIENT_ID: requiredString,
  GOOGLE_CLIENT_SECRET: requiredString,
  // Required unless OPEN_SIGNUP is on (checked in crossFieldIssues, so the message stays the same).
  ALLOWED_EMAILS: emailList.optional(),

  // --- Model (BYOK) ---
  AI_PROVIDER: z
    .enum(['google', 'openai', 'anthropic', 'openai-compatible'], {
      error: 'must be one of google, openai, anthropic, openai-compatible',
    })
    .default('google'),
  AI_API_KEY: optionalString,
  AI_BASE_URL: z.url({ error: 'must be a URL' }).optional(),
  AI_MODEL_FAST: optionalString,
  AI_MODEL_SMART: optionalString,
  AI_MODEL_FALLBACK: optionalString,

  // --- Storage ---
  BLOB_DRIVER: z.enum(['local', 's3', 'postgres'], { error: 'must be local, s3 or postgres' }).default('local'),
  BLOB_LOCAL_DIR: z.string().default('./data/blobs'),
  S3_ENDPOINT: z.url({ error: 'must be a URL' }).optional(),
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_REGION: optionalString,

  // --- Gmail sync ---
  SYNC_INTERVAL_SECONDS: z.coerce
    .number({ error: 'must be a number' })
    .int({ error: 'must be a whole number of seconds' })
    .positive({ error: 'must be greater than 0' })
    .default(60),
  GMAIL_PUBSUB_TOPIC: optionalString,
  PUBSUB_PUSH_SA_EMAIL: z.email({ error: 'must be an email address' }).optional(),
  WEBHOOK_AUDIENCE: optionalString,

  // --- Hosted trial ---
  /** Off by default (self-hosted). On: any Google account that completes OAuth gets an account, and ALLOWED_EMAILS is not used. Needs ENFORCE_EMAIL_ALLOWANCE. */
  OPEN_SIGNUP: z
    .enum(['1', '0', 'true', 'false'], { error: 'must be 1, 0, true or false' })
    .default('0')
    .transform((v) => v === '1' || v === 'true'),
  /** Off by default (self-hosted). On: each account gets `clients.email_allowance` emails that end in a draft or an Amber card, and at most `clients.triage_limit` triaged emails a day. */
  ENFORCE_EMAIL_ALLOWANCE: z
    .enum(['1', '0', 'true', 'false'], { error: 'must be 1, 0, true or false' })
    .default('0')
    .transform((v) => v === '1' || v === 'true'),

  /** Server secret for the fingerprint Delete my data keeps (hosted). Changing it forgets every kept record. */
  USAGE_FINGERPRINT_KEY: z.string().min(32, { error: 'must be at least 32 characters' }).optional(),

  // --- Worker ---
  WORKER_API_KEY: optionalString,
  WORKER_URL: z.url({ error: 'must be a URL' }).optional(),
  /** Set by Vercel itself ("1"), where no worker process can run. */
  VERCEL: optionalString,
});

type Env = z.infer<typeof envSchema>;

export type AIProvider = Env['AI_PROVIDER'];

export interface AppConfig {
  nodeEnv: Env['NODE_ENV'];
  port?: number;
  /** Public base URL of the dashboard, without a trailing slash. */
  appUrl: string;
  databaseUrl: string;
  /** HMAC key for the session cookie (32+ characters). */
  sessionSecret: string;
  /** 32 bytes as 64 hex characters; encrypts OAuth refresh tokens at rest. */
  tokenEncryptionKey: string;
  /** Lowercased; the only accounts the OAuth callback accepts. Never empty, unless `openSignup` is on (then unused and possibly empty). */
  allowedEmails: string[];
  /** Hosted: any Google account may sign in. Always together with `allowance.enforce`. */
  openSignup: boolean;
  /** Keys the email fingerprint Delete my data keeps. Always set when `openSignup` is. */
  usageFingerprintKey?: string;
  /** `redirectUri` is `${appUrl}/api/auth/callback`. */
  google: { clientId: string; clientSecret: string; redirectUri: string };
  ai: {
    provider: AIProvider;
    apiKey?: string;
    baseUrl?: string;
    models: { fast: string; smart: string; fallback?: string };
  };
  blob:
    | { driver: 'local'; localDir: string }
    | { driver: 'postgres' }
    | {
        driver: 's3';
        s3: { endpoint?: string; bucket: string; accessKeyId: string; secretAccessKey: string; region?: string };
      };
  sync: {
    intervalSeconds: number;
    pubsubTopic?: string;
    pubsubPushServiceAccount?: string;
    webhookAudience?: string;
  };
  worker: { apiKey?: string; url?: string };
  /** On Vercel without a WORKER_URL: the first Scan & draft call runs the onboarding scan. */
  onboardOnDemand: boolean;
  /** `enforce`: stop processing new email for an account once its allowance or triage backstop is used. */
  allowance: { enforce: boolean };
}

/** Treat `FOO=` (empty, as dotenv files often leave it) the same as unset. */
function normalize(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    const trimmed = value?.trim();
    out[key] = trimmed === '' ? undefined : trimmed;
  }
  return out;
}

/** Rules that span several variables. Run on the raw env so they report alongside field errors. */
function crossFieldIssues(env: Record<string, string | undefined>): string[] {
  const issues: string[] = [];
  const on = (v: string | undefined) => v === '1' || v === 'true';
  if (!on(env.OPEN_SIGNUP) && !env.ALLOWED_EMAILS) {
    issues.push('ALLOWED_EMAILS: is required: the comma-separated emails allowed to connect to this instance');
  }
  // Anyone may sign in, so every account must be capped: otherwise the model key is unbounded.
  if (on(env.OPEN_SIGNUP) && !on(env.ENFORCE_EMAIL_ALLOWANCE)) {
    issues.push('ENFORCE_EMAIL_ALLOWANCE: must be on when OPEN_SIGNUP is on (open sign-up without limits would spend your model key without bound)');
  }
  if (on(env.OPEN_SIGNUP) && !env.USAGE_FINGERPRINT_KEY) {
    issues.push('USAGE_FINGERPRINT_KEY: is required when OPEN_SIGNUP is on (32+ random characters; keeps the free allowance from restarting after Delete my data)');
  }
  // Local OpenAI-compatible servers (Ollama etc.) usually run without a key.
  if (!env.AI_API_KEY && env.AI_PROVIDER !== 'openai-compatible') {
    issues.push('AI_API_KEY: is required (except when AI_PROVIDER=openai-compatible)');
  }
  if (!env.AI_MODEL_FAST) issues.push('AI_MODEL_FAST: is required');
  if (!env.AI_MODEL_SMART) issues.push('AI_MODEL_SMART: is required');
  if (env.AI_PROVIDER === 'openai-compatible' && !env.AI_BASE_URL) {
    issues.push('AI_BASE_URL: is required when AI_PROVIDER=openai-compatible');
  }

  if (env.BLOB_DRIVER === 's3') {
    for (const key of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
      if (!env[key]) issues.push(`${key}: is required when BLOB_DRIVER=s3`);
    }
  }

  // Push mode (spec §6.2): the webhook verifies the Google-signed OIDC token
  // against both values and fails closed, so it can't run without them.
  if (env.GMAIL_PUBSUB_TOPIC) {
    for (const key of ['PUBSUB_PUSH_SA_EMAIL', 'WEBHOOK_AUDIENCE'] as const) {
      if (!env[key]) issues.push(`${key}: is required when GMAIL_PUBSUB_TOPIC is set`);
    }
  }
  return issues;
}

function toConfig(env: Env): AppConfig {
  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    appUrl: env.APP_URL.replace(/\/+$/, ''),
    databaseUrl: env.DATABASE_URL,
    sessionSecret: env.SESSION_SECRET,
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY,
    allowedEmails: env.ALLOWED_EMAILS ?? [],
    openSignup: env.OPEN_SIGNUP,
    usageFingerprintKey: env.USAGE_FINGERPRINT_KEY,
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: `${env.APP_URL.replace(/\/+$/, '')}/api/auth/callback`,
    },
    ai: {
      provider: env.AI_PROVIDER,
      apiKey: env.AI_API_KEY,
      baseUrl: env.AI_BASE_URL,
      // Presence of fast/smart is guaranteed by crossFieldIssues.
      models: { fast: env.AI_MODEL_FAST!, smart: env.AI_MODEL_SMART!, fallback: env.AI_MODEL_FALLBACK },
    },
    blob:
      env.BLOB_DRIVER === 's3'
        ? {
            driver: 's3',
            s3: {
              endpoint: env.S3_ENDPOINT,
              // Presence is guaranteed by crossFieldIssues.
              bucket: env.S3_BUCKET!,
              accessKeyId: env.S3_ACCESS_KEY_ID!,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
              region: env.S3_REGION,
            },
          }
        : env.BLOB_DRIVER === 'postgres'
          ? { driver: 'postgres' }
          : { driver: 'local', localDir: env.BLOB_LOCAL_DIR },
    sync: {
      intervalSeconds: env.SYNC_INTERVAL_SECONDS,
      pubsubTopic: env.GMAIL_PUBSUB_TOPIC,
      pubsubPushServiceAccount: env.PUBSUB_PUSH_SA_EMAIL,
      webhookAudience: env.WEBHOOK_AUDIENCE,
    },
    worker: { apiKey: env.WORKER_API_KEY, url: env.WORKER_URL },
    onboardOnDemand: Boolean(env.VERCEL) && !env.WORKER_URL,
    allowance: { enforce: env.ENFORCE_EMAIL_ALLOWANCE },
  };
}

/** True when `email` (any case, surrounding spaces ignored) is in `allowedEmails`. */
export function isEmailAllowed(allowedEmails: readonly string[], email: string | null | undefined): boolean {
  if (!email) return false;
  return allowedEmails.includes(email.trim().toLowerCase());
}

/**
 * Validates the environment once and returns a typed config.
 * @throws {ConfigError} listing every problem found, not just the first.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const normalized = normalize(env);
  const parsed = envSchema.safeParse(normalized);

  const issues: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push(`${issue.path.join('.') || '(env)'}: ${issue.message}`);
    }
  }
  issues.push(...crossFieldIssues(normalized));

  if (issues.length > 0 || !parsed.success) {
    throw new ConfigError(issues);
  }
  return toConfig(parsed.data);
}
