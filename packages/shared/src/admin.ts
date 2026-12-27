import { z } from "zod";
import { legalVersions } from "./auth.js";
import {
  aiProtocolSchema,
  platformSchema,
  storageNodeStatusSchema,
  userStatusSchema,
  workerHeartbeatStatusSchema,
} from "./enums.js";
import { type adminJobSchema, alertSubscriptionsSchema } from "./insights.js";
import { workerConcurrencySchema } from "./limits.js";
import {
  profileUserSchema,
  quotaTierSchema,
  quotaUsageSchema,
} from "./resources.js";
import {
  siteAvailabilitySchema,
  siteAvailabilityWriteSchema,
} from "./site-availability.js";
import { tourSchema } from "./tour.js";
import { httpUrlSchema } from "./workspace.js";

const count = z.int().nonnegative();
const timestamp = z.iso.datetime();
const id = z.string().min(1);
const name = z.string().trim().min(1).max(80);
const secret = z.union([
  z.string().min(1).max(4096),
  z.literal("").transform(() => undefined),
]);
const publicEndpoint = z
  .url({ protocol: /^https?$/, normalize: true })
  .pipe(z.string().regex(/^https?:\/\/[^/?#@]+(?:\/[^?#]*)?$/));

export const adminUserSchema = profileUserSchema.extend({
  createdAt: timestamp,
  tierId: id.nullable(),
  quotaTier: quotaTierSchema.nullable(),
  usage: quotaUsageSchema,
});

export const adminQuotaTierSchema = quotaTierSchema.extend({
  assignedUsers: count,
});

export const adminUserUpdateSchema = z
  .strictObject({
    status: userStatusSchema.optional(),
    tierId: id.optional(),
  })
  .refine(({ status, tierId }) => status !== undefined || tierId !== undefined);

const tierCapacity = z.int().positive();
const quotaTierFields = z.strictObject({
  name,
  maxAccounts: count.max(2_147_483_647),
  maxDailyPublishes: count.max(2_147_483_647),
  maxStorageBytes: tierCapacity,
  maxFileSizeBytes: tierCapacity,
  isDefault: z.boolean().optional(),
});
function fitsTier(input: Partial<z.infer<typeof quotaTierFields>>) {
  return (
    input.maxFileSizeBytes === undefined ||
    input.maxStorageBytes === undefined ||
    input.maxFileSizeBytes <= input.maxStorageBytes
  );
}
const fileLimitIssue = { path: ["maxFileSizeBytes"] };
export const quotaTierPatchSchema = quotaTierFields
  .partial()
  .refine(fitsTier, fileLimitIssue);
export const quotaTierInputSchema = quotaTierFields.refine(
  fitsTier,
  fileLimitIssue,
);

const storageNodeFields = {
  name,
  accountId: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{32}$/),
  bucket: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),

  status: storageNodeStatusSchema,
  capacityLimitBytes: count,
};

const billingWindow = z.strictObject({
  periodStart: timestamp,
  periodEnd: timestamp,
});
export const storageNodeInputSchema = z.strictObject({
  ...storageNodeFields,
  analyticsToken: secret.optional(),
  accessKeyId: secret.optional(),
  secretAccessKey: secret.optional(),
});

export const storageNodePatchSchema = storageNodeInputSchema.partial();

export const storagePreflightSchema = storageNodeInputSchema
  .pick({ accountId: true, bucket: true })
  .extend({
    accessKeyId: z.string().trim().min(1).max(4096),
    secretAccessKey: z.string().trim().min(1).max(4096),
    analyticsToken: z.string().trim().min(1).max(4096),
  });
export const storagePreflightResultSchema = z.strictObject({
  storage: z.boolean(),
  analytics: z.boolean(),
  cors: z.enum(["compatible", "incomplete", "unknown"]),
  period: billingWindow.nullable(),
  issue: z
    .enum([
      "rate",
      "upstream",
      "period",
      "billing",
      "budget",
      "missing",
      "bucket",
      "permission",
    ])
    .optional(),
});
export const r2SyncSchema = z.object({ taskId: id });
export const r2SyncAuditSchema = r2SyncSchema.extend({ reused: z.boolean() });
export const r2CooldownSchema = z.object({ retryAt: timestamp });
export const r2FailureSchema = z.enum([
  "bucket",
  "inventory",
  "budget",
  "permission",
  "rate",
  "missing",
  "upstream",
  "period",
]);
export const r2Limits = {
  bytes: 9000000000,
  a: 900000,
  b: 9000000,
  margin: 100,
  freshnessMs: 15 * 60000,
};
export const r2PauseReasonSchema = z.enum([
  "STATS_UNAVAILABLE",
  "PERIOD_END",
  "STORAGE_LIMIT",
  "CLASS_A_LIMIT",
  "CLASS_B_LIMIT",
]);
export const adminStorageNodeSchema = z.object({
  ...storageNodeFields,
  id,
  writeAvailable: z.boolean(),
  pauseReason: r2PauseReasonSchema.nullable(),
  hasAnalyticsToken: z.boolean(),
  reservedBytes: count,
  lastSuccessAt: timestamp.nullable(),
  objectBytes: count.nullable(),
  classA: count.nullable(),
  classB: count.nullable(),
  sampleAt: timestamp.nullable(),
  operationsAt: timestamp.nullable(),
  nextSyncAt: timestamp.nullable(),
  fresh: z.boolean(),
  hasCredentials: z.boolean(),
  usedBytes: count,
});

const healthStatus = z.object({ online: z.boolean() });

const processStatsSchema = z.object({
  averageCpuCores: z.number().nonnegative(),
  rssBytes: count,
});
const workerCounters = z.object({
  publishConcurrency: workerConcurrencySchema,
  syncConcurrency: workerConcurrencySchema,
  cleanupConcurrency: workerConcurrencySchema,
});

export const workerHeartbeatSchema = z.object({
  workerId: id,
  status: workerHeartbeatStatusSchema,
  startedAt: timestamp,
  lastHeartbeatAt: timestamp,
  metadata: workerCounters.extend({
    process: processStatsSchema.nullable().catch(null),
  }),
});

const redisStatus = healthStatus.extend({
  latencyMs: count.nullable(),
  usedBytes: count.nullable(),
  maxBytes: count.nullable(),
  connections: count.nullable(),
  hits: count.nullable(),
  misses: count.nullable(),
  evictions: count.nullable(),
  aof: z.boolean().nullable(),
});
export const adminHealthSchema = z.object({
  redis: z.object({ core: redisStatus, cache: redisStatus }),
  pendingDispatch: count.nullable(),
  dispatchDelaySeconds: count.nullable(),
  dispatchThresholdSeconds: count.positive().nullable(),
  recentActiveUsers: count.nullable(),
  web: healthStatus.extend({ process: processStatsSchema.nullable() }),
  postgres: healthStatus.extend({
    latencyMs: count.nullable(),
    sizeBytes: count.nullable(),
  }),
  caddy: healthStatus.extend({
    responses: z
      .object({
        from: timestamp,
        to: timestamp,
        codes: z.record(z.string().regex(/^[1-5]\d{2}$/), count),
      })
      .nullable(),
  }),
  worker: healthStatus.extend({
    lastHeartbeatAt: timestamp.nullable(),
    heartbeats: z.array(workerHeartbeatSchema),
  }),
  storage: z.array(z.object({ id, name, usedBytes: count })),
  rootDiskFreeBytes: count,
  counts: z.object({
    queued: count.nullable(),
    running: count.nullable(),
    failed: count.nullable(),
    manualReview: count.nullable(),
    deleteFailed: count.nullable(),
  }),
});

export const siteSettingsSchema = z.strictObject({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .max(253)
    .regex(
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
    )
    .refine((domain) => URL.canParse(`https://${domain}`)),
});

export const defaultSupportEmail = "support@example.com";

const policyDates = z.strictObject({
  version: z.string().min(1),
  effectiveOn: z.iso.date(),
  updatedOn: z.iso.date(),
});

const contact = z.strictObject({
  supportEmail: z.email().max(254).default(defaultSupportEmail),
  operatorName: z.string().trim().max(160).default(""),
  privacy: policyDates.optional(),
  terms: policyDates.optional(),
});

export const publicContactSchema = contact.extend({
  privacy: policyDates
    .extend({ version: z.literal(legalVersions.privacy) })
    .optional(),
  terms: policyDates
    .extend({ version: z.literal(legalVersions.terms) })
    .optional(),
});

// A text revision must not silently inherit the dates of a different version.
export const storedPublicContactSchema = contact.transform((value) => {
  if (value.privacy?.version !== legalVersions.privacy) delete value.privacy;
  if (value.terms?.version !== legalVersions.terms) delete value.terms;
  return value;
});

export const platformCheckSchema = z.strictObject({ platform: platformSchema });
export const platformSettingsInputSchema = z.strictObject({
  clientId: z.string().trim().max(512),
  clientSecret: secret.optional(),
});
const platformSettingsSchema = platformSettingsInputSchema
  .omit({ clientSecret: true })
  .extend({ hasSecret: z.boolean() });
export const aiRequestTimeoutMs = 30_000;
export const aiRequestMaxRetries = 1;

export function smtpTransportOptions(port: number, username: string) {
  return {
    secure: port === 465,
    requireTLS: port !== 465 && Boolean(username),
  };
}

export const aiSettingsInputSchema = z.strictObject({
  enabled: z.boolean(),
  baseUrl: z.union([publicEndpoint, z.literal("")]),
  model: z.string().trim().max(200),
  protocol: aiProtocolSchema,
  apiKey: secret.optional(),
});
export const aiSettingsTestSchema = aiSettingsInputSchema.partial();
export const aiModelsResultSchema = z.object({
  models: z.array(z.string().min(1)),
});
export const aiTestResultSchema = z.object({
  protocol: aiProtocolSchema,
  path: z.string(),
});
const adminAiSettingsSchema = aiSettingsInputSchema
  .omit({ apiKey: true })
  .extend({ hasSecret: z.boolean() });

const mailAddress = z.string().trim().pipe(z.email().max(254));
export const smtpSettingsInputSchema = z.strictObject({
  enabled: z.boolean(),
  host: z
    .string()
    .trim()
    .max(253)
    .regex(/^[a-zA-Z0-9.:-]*$/),
  port: z.int().min(1).max(65535),
  from: z.union([mailAddress, z.literal("")]),
  username: z.string().trim().max(254),
  password: secret.optional(),
});
export const smtpTestInputSchema = smtpSettingsInputSchema
  .partial()
  .extend({ to: mailAddress });
export const smtpTestResultSchema = z.object({ to: z.email() });
const smtpSettingsSchema = smtpSettingsInputSchema
  .omit({ password: true })
  .extend({ hasSecret: z.boolean() });

export const registrationSettingsSchema = z.strictObject({
  registrationEnabled: z.boolean(),
});
export const RECOMMENDED_RUNTIME_SETTINGS = {
  activeWindowDays: 14,
  syncIntervalHours: 12,
  syncCooldownHours: 2,
  retentionDays: 3,
  unpublishedRetentionDays: 1,
  publishConcurrency: 3,
  syncConcurrency: 5,
  cleanupConcurrency: 3,
} as const;

const retentionDaysSchema = z.int().min(0).max(365);
const daysWithinYear = z.int().min(1).max(365);
export const storagePolicySchema = z.strictObject({
  unpublishedRetentionDays: daysWithinYear.default(
    RECOMMENDED_RUNTIME_SETTINGS.unpublishedRetentionDays,
  ),
  retentionDays: retentionDaysSchema.default(
    RECOMMENDED_RUNTIME_SETTINGS.retentionDays,
  ),
});
export const schedulerSettingsSchema = workerCounters.strict().extend({
  activeWindowDays: daysWithinYear.default(
    RECOMMENDED_RUNTIME_SETTINGS.activeWindowDays,
  ),
  syncIntervalHours: z
    .int()
    .min(1)
    .max(168)
    .default(RECOMMENDED_RUNTIME_SETTINGS.syncIntervalHours),
  syncCooldownHours: z
    .int()
    .min(1)
    .max(48)
    .default(RECOMMENDED_RUNTIME_SETTINGS.syncCooldownHours),
});

export const schedulerRuntimeSchema = z.object({
  workerConcurrency: workerCounters.partial().optional(),
  activeWindowDays: schedulerSettingsSchema.shape.activeWindowDays,
  syncIntervalHours: schedulerSettingsSchema.shape.syncIntervalHours,
  syncCooldownHours: schedulerSettingsSchema.shape.syncCooldownHours,
});

export type SchedulerEnvDefaults = {
  WORKER_PUBLISH_CONCURRENCY: number;
  WORKER_SYNC_CONCURRENCY: number;
  WORKER_CLEANUP_CONCURRENCY: number;
};
export function resolveScheduler(
  stored: unknown,
  envDefaults: SchedulerEnvDefaults,
): z.infer<typeof schedulerSettingsSchema> {
  const { workerConcurrency, ...policy } = schedulerRuntimeSchema.parse(
    stored ?? {},
  );
  return schedulerSettingsSchema.parse({
    ...policy,
    publishConcurrency:
      workerConcurrency?.publishConcurrency ??
      envDefaults.WORKER_PUBLISH_CONCURRENCY,
    syncConcurrency:
      workerConcurrency?.syncConcurrency ?? envDefaults.WORKER_SYNC_CONCURRENCY,
    cleanupConcurrency:
      workerConcurrency?.cleanupConcurrency ??
      envDefaults.WORKER_CLEANUP_CONCURRENCY,
  });
}

export const domainDeploymentSchema = z.object({
  id: z.uuid(),
  domain: siteSettingsSchema.shape.domain,
  status: z.enum(["pending", "failed"]),
});
const version = { expectedUpdatedAt: timestamp.nullable().optional() };
const singleSettingInputs = {
  site: siteSettingsSchema.extend(version),
  site_availability: siteAvailabilityWriteSchema,
  public_contact: publicContactSchema.extend(version),
  auth: registrationSettingsSchema.extend(version),
  platform_tiktok: platformSettingsInputSchema.extend(version),
  platform_youtube: platformSettingsInputSchema.extend(version),
  ai: aiSettingsInputSchema.extend(version),
  smtp: smtpSettingsInputSchema.extend(version),
};
const runtimeVersion = { expectedUpdatedAt: timestamp.nullable() };
export const runtimeSettingsInputSchema = z
  .strictObject({
    storage_policy: storagePolicySchema
      .extend({
        ...runtimeVersion,
        retentionDays: retentionDaysSchema,
        unpublishedRetentionDays: daysWithinYear,
      })
      .optional(),
    scheduler: schedulerSettingsSchema
      .extend({ ...runtimeVersion, activeWindowDays: daysWithinYear })
      .optional(),
  })
  .refine((value) => value.storage_policy || value.scheduler);
export const adminSettingInputs = {
  ...singleSettingInputs,
  runtime: runtimeSettingsInputSchema,
};

const settingGroup = z.enum([
  ...(Object.keys(singleSettingInputs) as (keyof typeof singleSettingInputs)[]),
  "storage_policy",
  "scheduler",
] as const);
export const adminSettingsSchema = z.object({
  tour: tourSchema,
  alertSubscriptions: alertSubscriptionsSchema,
  versions: z.partialRecord(settingGroup, timestamp.nullable()).optional(),
  invalidGroups: z.array(settingGroup).optional(),
  site_availability: siteAvailabilitySchema,
  site: z.object({
    domain: z.union([siteSettingsSchema.shape.domain, z.literal("")]),
    caddySyncedAt: timestamp.nullable(),
    ipAccessClosedAt: timestamp.nullable().optional(),
    deployment: domainDeploymentSchema.optional(),
  }),
  public_contact: publicContactSchema,
  oauthCallbacks: z.record(platformSchema, httpUrlSchema),
  platforms: z.record(platformSchema, platformSettingsSchema),
  ai: adminAiSettingsSchema,
  smtp: smtpSettingsSchema,
  auth: registrationSettingsSchema,
  storage_policy: storagePolicySchema,
  scheduler: schedulerSettingsSchema,
});

export type AdminQuotaTier = z.infer<typeof adminQuotaTierSchema>;
export type AdminUser = z.infer<typeof adminUserSchema>;
export type AdminUserUpdate = z.infer<typeof adminUserUpdateSchema>;
export type QuotaTierInput = z.infer<typeof quotaTierInputSchema>;
export type AdminStorageNode = z.infer<typeof adminStorageNodeSchema>;
export type StorageNodeInput = z.infer<typeof storageNodeInputSchema>;
export type AdminJob = z.infer<typeof adminJobSchema>;
export type AdminHealth = z.infer<typeof adminHealthSchema>;
export type WorkerHeartbeat = z.infer<typeof workerHeartbeatSchema>;
export type AdminSettings = z.infer<typeof adminSettingsSchema>;
