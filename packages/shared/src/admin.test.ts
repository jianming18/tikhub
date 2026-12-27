import { expect, it } from "vitest";
import {
  quotaTierInputSchema,
  quotaTierPatchSchema,
  RECOMMENDED_RUNTIME_SETTINGS,
  resolveScheduler,
  runtimeSettingsInputSchema,
  schedulerRuntimeSchema,
  schedulerSettingsSchema,
  storagePolicySchema,
} from "./admin.js";
import {
  adminAlertTypeSchema,
  alertInputSchema,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
} from "./insights.js";

it("validates tier capacities together without requiring both on a patch", () => {
  const tier = {
    name: "Small",
    maxAccounts: 0,
    maxDailyPublishes: 0,
    maxStorageBytes: 1,
    maxFileSizeBytes: 1,
  };
  expect(quotaTierInputSchema.safeParse(tier).success).toBe(true);
  for (const limits of [
    { maxFileSizeBytes: 0 },
    { maxStorageBytes: 0 },
    { maxStorageBytes: 1, maxFileSizeBytes: 2 },
    { maxAccounts: 2147483648 },
  ]) {
    expect(quotaTierInputSchema.safeParse({ ...tier, ...limits }).success).toBe(
      false,
    );
    expect(quotaTierPatchSchema.safeParse(limits).success).toBe(false);
  }
  expect(quotaTierPatchSchema.safeParse({ maxFileSizeBytes: 2 }).success).toBe(
    true,
  );
});

it("accepts every default alert rule with a four-hour cooldown", () => {
  expect(DEFAULT_ALERT_COOLDOWN_SECONDS).toBe(14400);
  for (const type of adminAlertTypeSchema.options) {
    expect(
      alertInputSchema.safeParse({
        enabled: true,
        threshold: defaultAlertThresholds[type],
        cooldownSeconds: DEFAULT_ALERT_COOLDOWN_SECONDS,
      }).success,
    ).toBe(true);
  }
});

it("identifies the Redis threshold field on invalid instance counts", () => {
  const result = alertInputSchema.safeParse({
    enabled: true,
    threshold: { offlineInstances: 3 },
    cooldownSeconds: 60,
  });
  expect(result.error?.issues[0]?.path).toEqual([
    "threshold",
    "offlineInstances",
  ]);
});

it("uses the recommended runtime defaults without overriding saved retention", () => {
  expect(RECOMMENDED_RUNTIME_SETTINGS).toEqual({
    activeWindowDays: 14,
    syncIntervalHours: 12,
    syncCooldownHours: 2,
    retentionDays: 3,
    unpublishedRetentionDays: 1,
    publishConcurrency: 3,
    syncConcurrency: 5,
    cleanupConcurrency: 3,
  });
  const { retentionDays, unpublishedRetentionDays, ...scheduler } =
    RECOMMENDED_RUNTIME_SETTINGS;
  expect(storagePolicySchema.parse({})).toEqual({
    retentionDays,
    unpublishedRetentionDays,
  });
  expect(storagePolicySchema.parse({ retentionDays: 7 }).retentionDays).toBe(7);
  expect(
    schedulerSettingsSchema.parse({
      publishConcurrency: 3,
      syncConcurrency: 5,
      cleanupConcurrency: 3,
    }),
  ).toEqual(scheduler);
});

it("defaults legacy scheduler records and bounds sync settings", () => {
  expect(
    schedulerRuntimeSchema.parse({
      jobsRetentionDays: 20,
      alertRetentionDays: 1,
      auditRetentionDays: 20,
    }),
  ).toEqual(schedulerRuntimeSchema.parse({}));
  expect(schedulerRuntimeSchema.parse({})).toMatchObject({
    syncIntervalHours: 12,
    syncCooldownHours: 2,
  });
  for (const shape of [
    schedulerRuntimeSchema.shape,
    schedulerSettingsSchema.shape,
  ]) {
    for (const [field, min, max] of [
      ["syncIntervalHours", 1, 168],
      ["syncCooldownHours", 1, 48],
    ] as const) {
      for (const n of [min, max]) expect(shape[field].parse(n)).toBe(n);
      for (const n of [min - 1, max + 1, min + 0.5])
        expect(shape[field].safeParse(n).success).toBe(false);
    }
  }
});

it("requires a version per submitted runtime group and validates retention limits", () => {
  const check = (input: unknown) =>
    runtimeSettingsInputSchema.safeParse(input).success;
  for (const input of [
    {},
    { storage_policy: { retentionDays: 7, unpublishedRetentionDays: 1 } },
    { storage_policy: { retentionDays: 7, expectedUpdatedAt: null } },
    { storage_policy: { expectedUpdatedAt: null } },
    {
      storage_policy: {
        retentionDays: 1,
        unpublishedRetentionDays: 1,
        expectedUpdatedAt: "bad",
      },
    },
    { unknown: true },
  ])
    expect(check(input)).toBe(false);
  for (const unpublishedRetentionDays of [-1, 0, 1, 1.5, 365, 366]) {
    const valid = [1, 365].includes(unpublishedRetentionDays);
    expect(
      storagePolicySchema.safeParse({ unpublishedRetentionDays }).success,
    ).toBe(valid);
    expect(
      check({
        storage_policy: {
          retentionDays: 0,
          unpublishedRetentionDays,
          expectedUpdatedAt: null,
        },
      }),
    ).toBe(valid);
  }
  for (const retentionDays of [-1, 0, 0.5, 1, 365, 366]) {
    const valid = [0, 1, 365].includes(retentionDays);
    expect(storagePolicySchema.safeParse({ retentionDays }).success).toBe(
      valid,
    );
    expect(
      check({
        storage_policy: {
          retentionDays,
          unpublishedRetentionDays: 1,
          expectedUpdatedAt: null,
        },
      }),
    ).toBe(valid);
  }
  const scheduler = {
    publishConcurrency: 5,
    syncConcurrency: 10,
    cleanupConcurrency: 5,
    activeWindowDays: 14,
  };
  expect(check({ scheduler })).toBe(false);
  expect(
    runtimeSettingsInputSchema.parse({
      scheduler: { ...scheduler, expectedUpdatedAt: null },
    }).scheduler,
  ).toMatchObject({
    syncIntervalHours: 12,
    syncCooldownHours: 2,
  });
});

it("resolves stored scheduler settings with env concurrency fallbacks", () => {
  const env = {
    WORKER_PUBLISH_CONCURRENCY: 5,
    WORKER_SYNC_CONCURRENCY: 10,
    WORKER_CLEANUP_CONCURRENCY: 3,
  };
  for (const stored of [undefined, null, {}])
    expect(resolveScheduler(stored, env)).toEqual({
      publishConcurrency: 5,
      syncConcurrency: 10,
      cleanupConcurrency: 3,
      activeWindowDays: 14,
      syncIntervalHours: 12,
      syncCooldownHours: 2,
    });
  expect(
    resolveScheduler(
      {
        workerConcurrency: { syncConcurrency: 2 },
        syncIntervalHours: 6,
      },
      env,
    ),
  ).toMatchObject({
    publishConcurrency: 5,
    syncConcurrency: 2,
    cleanupConcurrency: 3,
    syncIntervalHours: 6,
  });
  expect(() =>
    resolveScheduler({ workerConcurrency: { publishConcurrency: 0 } }, env),
  ).toThrow();
});
