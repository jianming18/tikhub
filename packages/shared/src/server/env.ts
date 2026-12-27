import { Buffer } from "node:buffer";
import process from "node:process";
import { z } from "zod";
import { RECOMMENDED_RUNTIME_SETTINGS } from "../admin.js";
import { workerConcurrencySchema } from "../limits.js";
import { tiktokWebhookModeSchema } from "../tiktok-webhook.js";
import { youtubeWebhookModeSchema } from "../youtube-webhook.js";
import { isEncryptionMasterKey } from "./crypto.js";

const nodeEnvSchema = z.enum(["development", "test", "production"]);
const databaseUrlSchema = z.url({
  protocol: /^postgres(?:ql)?$/,
  hostname: /.+/,
});
const httpUrlSchema = z
  .url({ protocol: /^https?$/, hostname: /.+/ })
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  }, "URL must not contain credentials");

const databaseEnvSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
});

const commonEnvSchema = databaseEnvSchema.extend({
  NODE_ENV: nodeEnvSchema.default("production"),
  ENCRYPTION_MASTER_KEY: z.string().refine(isEncryptionMasterKey),
});

const optionalValue = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    schema.optional(),
  );

const concurrency = (fallback: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(workerConcurrencySchema)
    .default(fallback);

const workerLimits = {
  WORKER_PUBLISH_CONCURRENCY: concurrency(
    RECOMMENDED_RUNTIME_SETTINGS.publishConcurrency,
  ),
  WORKER_SYNC_CONCURRENCY: concurrency(
    RECOMMENDED_RUNTIME_SETTINGS.syncConcurrency,
  ),
  WORKER_CLEANUP_CONCURRENCY: concurrency(
    RECOMMENDED_RUNTIME_SETTINGS.cleanupConcurrency,
  ),
};

export const webEnvSchema = commonEnvSchema.extend({
  ...workerLimits,
  BETTER_AUTH_SECRET: z
    .string()
    .refine((value) => Buffer.byteLength(value.trim()) >= 32),
  BETTER_AUTH_URL: httpUrlSchema,
  SETUP_TOKEN_FILE: z.literal("/var/lib/tikhub-setup/setup-token").optional(),
  SETUP_TOKEN: optionalValue(z.string().regex(/^\S+$/)),
  CADDY_ADMIN_URL: optionalValue(httpUrlSchema),
  TRUST_CADDY_CLIENT_IP: z.enum(["true", "false"]).optional(),
  TIKTOK_WEBHOOK_MODE: tiktokWebhookModeSchema.optional(),
  YOUTUBE_WEBHOOK_MODE: youtubeWebhookModeSchema.optional(),
});

const apiPortSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.int().min(1).max(65535));

const bodyLimitSchema = z
  .string()
  .regex(/^\d+(?:b|kb|mb|gb)?$/i, "Expected a byte size such as 16mb");

export const apiEnvSchema = webEnvSchema.extend({
  API_PORT: apiPortSchema.default(3001),
  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_BODY_LIMIT: bodyLimitSchema.default("16mb"),
  API_DISABLE_BACKGROUND_JOBS: z.enum(["true", "false"]).default("false"),
});

const temporalAddressSchema = z
  .string()
  .trim()
  .refine((value) => {
    const match = /^(?:\[[0-9a-fA-F:]+\]|[^\s:]+):(\d{1,5})$/.exec(value);
    if (!match) return false;
    const port = Number(match[1]);
    return port >= 1 && port <= 65535;
  }, "Expected host:port");

const temporalNamespaceSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9._-]{1,255}$/);

const workerEngineSchema = z.enum(["bullmq", "temporal"]);

export const workerEnvSchema = commonEnvSchema.extend({
  WORKER_MEDIA_CONCURRENCY: concurrency(1),
  ...workerLimits,
  BETTER_AUTH_URL: optionalValue(httpUrlSchema),
  WORKER_ENGINE: workerEngineSchema.default("temporal"),
  TEMPORAL_ADDRESS: temporalAddressSchema.default("127.0.0.1:7233"),
  TEMPORAL_NAMESPACE: temporalNamespaceSchema.default("default"),
  TEMPORAL_TLS: optionalValue(z.enum(["true", "false"])),
  TEMPORAL_API_KEY: optionalValue(z.string().min(1)),
});

type Environment = Readonly<Record<string, string | undefined>>;

type EnvIssue = {
  variable: string;
  reason: "missing" | "invalid";
};

export class EnvironmentValidationError extends Error {
  readonly code = "INVALID_ENVIRONMENT";

  constructor(readonly issues: EnvIssue[]) {
    super(
      `Environment configuration failed (${issues.map(({ variable, reason }) => `${variable}: ${reason}`).join(", ")})`,
    );
    this.name = "EnvironmentValidationError";
  }
}

function parseEnv<T extends z.ZodType>(
  schema: T,
  env: Environment,
): z.output<T> {
  const result = schema.safeParse(env);
  if (result.success) {
    return result.data;
  }

  const variables = new Set(
    result.error.issues.map(({ path }) => String(path[0])),
  );
  const issues = [...variables].map(
    (variable): EnvIssue => ({
      variable,
      reason: env[variable] === undefined ? "missing" : "invalid",
    }),
  );
  throw new EnvironmentValidationError(issues);
}

export function parseWebEnv(env: Environment = process.env) {
  return parseEnv(webEnvSchema, env);
}

export function parseApiEnv(env: Environment = process.env) {
  return parseEnv(apiEnvSchema, env);
}

export function parseWorkerEnv(env: Environment = process.env) {
  return parseEnv(workerEnvSchema, env);
}

export function parseDatabaseEnv(env: Environment = process.env) {
  return parseEnv(databaseEnvSchema, env);
}

export function isDevelopmentEnvironment(): boolean {
  return process.env.NODE_ENV === nodeEnvSchema.enum.development;
}

export function mediaToolEnv() {
  return { PATH: z.string().min(1).parse(process.env.PATH) };
}

const redisUrl = z
  .url({ protocol: /^rediss?$/, hostname: /.+/ })
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.search && !url.hash && ["", "/"].includes(url.pathname);
  });
const timeout = (fallback: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.int().min(100).max(30000))
    .default(fallback);
const redisEnvSchema = z
  .object({
    REDIS_CORE_URL: redisUrl,
    REDIS_CACHE_URL: redisUrl,
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,64}$/)
      .default("tikhub"),
    REDIS_CONNECT_TIMEOUT_MS: timeout(2000),
    REDIS_COMMAND_TIMEOUT_MS: timeout(1000),
  })
  .superRefine((env, ctx) => {
    if (!URL.canParse(env.REDIS_CORE_URL) || !URL.canParse(env.REDIS_CACHE_URL))
      return;
    const core = new URL(env.REDIS_CORE_URL);
    const cache = new URL(env.REDIS_CACHE_URL);
    if (
      core.hostname === cache.hostname &&
      (core.port || "6379") === (cache.port || "6379")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["REDIS_CACHE_URL"],
        message: "Separate Redis instances required",
      });
    }
  });
export function parseRedisEnv(env: Environment = process.env) {
  return parseEnv(redisEnvSchema, env);
}
