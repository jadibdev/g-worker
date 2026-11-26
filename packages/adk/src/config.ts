import { z } from 'zod';

/**
 * Configuration loader (spec §4). Both the dashboard and the worker call
 * `loadConfig()` once at startup and pass the result to `createServices`.
 *
 * TRANSITION (P1): the schema accepts today's GCP variables alongside the
 * spec §4 ones so the Firestore/GCS/Vertex code keeps running. Rules that the
 * spec makes strict but today's deployments can't meet yet are relaxed and
 * marked `TODO(P2..P6)`. Each later PR tightens its own part:
 *   - P2: DATABASE_URL and TOKEN_ENCRYPTION_KEY required; drop GOOGLE_CLOUD_PROJECT (Firestore).
 *   - P3: drop CABINET_BUCKET / GOOGLE_APPLICATION_CREDENTIALS (GCS).
 *   - P4: AI_API_KEY + AI_MODEL_FAST/SMART required; drop GOOGLE_CLOUD_LOCATION (Vertex).
 *   - P5: PUBSUB_PUSH_SA_EMAIL + WEBHOOK_AUDIENCE required when GMAIL_PUBSUB_TOPIC is set.
 *   - P6: ALLOWED_EMAILS and SESSION_SECRET (32+ bytes) required; APP_URL replaces GOOGLE_REDIRECT_URI.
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
const optionalString = z.string().optional();

const emailList = z
  .string()
  .optional()
  .transform((v) => (v ? v.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean) : []))
  .pipe(z.array(z.email({ error: 'must be a comma-separated list of email addresses' })));

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number({ error: 'must be a number' }).int().positive().optional(),

  // --- Required (spec §4) ---
  APP_URL: z.url({ error: 'must be a URL, e.g. http://localhost:3000' }).optional(),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, { error: 'must be a postgres:// URL' })
    .optional(), // TODO(P2): required
  SESSION_SECRET: optionalString, // TODO(P6): required, 32+ bytes
  TOKEN_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, { error: 'must be 32 bytes as 64 hex characters' })
    .optional(), // TODO(P2): required
  GOOGLE_CLIENT_ID: requiredString,
  GOOGLE_CLIENT_SECRET: requiredString,
  ALLOWED_EMAILS: emailList, // TODO(P6): required, non-empty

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
  BLOB_DRIVER: z.enum(['local', 's3'], { error: 'must be local or s3' }).default('local'),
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

  // --- Worker ---
  WORKER_API_KEY: optionalString,
  WORKER_URL: z.url({ error: 'must be a URL' }).optional(),

  // --- Deprecated GCP variables (accepted during the transition only) ---
  /** @deprecated Firestore + Vertex project. Removed by P2/P4. */
  GOOGLE_CLOUD_PROJECT: optionalString,
  /** @deprecated Vertex region. Removed by P4. */
  GOOGLE_CLOUD_LOCATION: z.string().default('global'),
  /** @deprecated Service-account key file for Firestore/GCS. Removed by P2/P3. */
  GOOGLE_APPLICATION_CREDENTIALS: optionalString,
  /** @deprecated GCS bucket for the Cabinet. Removed by P3. */
  CABINET_BUCKET: optionalString,
  /** @deprecated OAuth redirect; P6 derives it from APP_URL. */
  GOOGLE_REDIRECT_URI: optionalString,
});

type Env = z.infer<typeof envSchema>;

export type AIProvider = Env['AI_PROVIDER'];

export interface AppConfig {
  nodeEnv: Env['NODE_ENV'];
  port?: number;
  appUrl?: string;
  databaseUrl?: string;
  sessionSecret?: string;
  tokenEncryptionKey?: string;
  allowedEmails: string[];
  google: { clientId: string; clientSecret: string; redirectUri?: string };
  ai: {
    provider: AIProvider;
    apiKey?: string;
    baseUrl?: string;
    models: { fast?: string; smart?: string; fallback?: string };
  };
  blob:
    | { driver: 'local'; localDir: string }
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
  /**
   * @deprecated Today's Firestore/GCS/Vertex backends read these. Present only
   * when GOOGLE_CLOUD_PROJECT is set; P2–P4 remove the whole block.
   */
  legacyGcp?: {
    projectId: string;
    location: string;
    credentialsFile?: string;
    cabinetBucket: string;
  };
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
  const legacyGcp = Boolean(env.GOOGLE_CLOUD_PROJECT);

  if (!env.DATABASE_URL && !legacyGcp) {
    issues.push('DATABASE_URL: is required (or the deprecated GOOGLE_CLOUD_PROJECT while Firestore is still in use)');
  }

  // While Vertex is the AI backend, GOOGLE_CLOUD_PROJECT stands in for AI_API_KEY.
  if (!legacyGcp || env.AI_API_KEY) {
    if (!env.AI_API_KEY) {
      issues.push('AI_API_KEY: is required (or the deprecated GOOGLE_CLOUD_PROJECT while Vertex is still in use)');
    }
    if (!env.AI_MODEL_FAST) issues.push('AI_MODEL_FAST: is required when AI_API_KEY is used');
    if (!env.AI_MODEL_SMART) issues.push('AI_MODEL_SMART: is required when AI_API_KEY is used');
  }
  if (env.AI_PROVIDER === 'openai-compatible' && !env.AI_BASE_URL) {
    issues.push('AI_BASE_URL: is required when AI_PROVIDER=openai-compatible');
  }

  if (env.BLOB_DRIVER === 's3') {
    for (const key of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
      if (!env[key]) issues.push(`${key}: is required when BLOB_DRIVER=s3`);
    }
  }

  // TODO(P5): require PUBSUB_PUSH_SA_EMAIL and WEBHOOK_AUDIENCE when GMAIL_PUBSUB_TOPIC is set.
  return issues;
}

function toConfig(env: Env): AppConfig {
  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    appUrl: env.APP_URL,
    databaseUrl: env.DATABASE_URL,
    sessionSecret: env.SESSION_SECRET,
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY,
    allowedEmails: env.ALLOWED_EMAILS,
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI,
    },
    ai: {
      provider: env.AI_PROVIDER,
      apiKey: env.AI_API_KEY,
      baseUrl: env.AI_BASE_URL,
      models: { fast: env.AI_MODEL_FAST, smart: env.AI_MODEL_SMART, fallback: env.AI_MODEL_FALLBACK },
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
        : { driver: 'local', localDir: env.BLOB_LOCAL_DIR },
    sync: {
      intervalSeconds: env.SYNC_INTERVAL_SECONDS,
      pubsubTopic: env.GMAIL_PUBSUB_TOPIC,
      pubsubPushServiceAccount: env.PUBSUB_PUSH_SA_EMAIL,
      webhookAudience: env.WEBHOOK_AUDIENCE,
    },
    worker: { apiKey: env.WORKER_API_KEY, url: env.WORKER_URL },
    legacyGcp: env.GOOGLE_CLOUD_PROJECT
      ? {
          projectId: env.GOOGLE_CLOUD_PROJECT,
          location: env.GOOGLE_CLOUD_LOCATION,
          credentialsFile: env.GOOGLE_APPLICATION_CREDENTIALS,
          cabinetBucket: env.CABINET_BUCKET ?? `${env.GOOGLE_CLOUD_PROJECT}-cabinet`,
        }
      : undefined,
  };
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
