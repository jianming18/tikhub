import {
  type AdminHealth,
  type AdminJob,
  adminHealthSchema,
  adminJobSchema,
  alertInputSchema,
  ERROR_CODES,
  incidentCode,
  jobStatusSchema,
  jobTypeSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { parseAdminTab, sections } from "./admin-sections";
import {
  diagnosticAdvice,
  safeJobDetails,
  serviceState,
} from "./service-state";

const health: AdminHealth = {
  redis: {
    core: {
      online: true,
      latencyMs: 2,
      usedBytes: 12345678,
      maxBytes: 536870912,
      connections: 8,
      hits: 245,
      misses: 13,
      evictions: 0,
      aof: true,
    },
    cache: {
      online: true,
      latencyMs: 1,
      usedBytes: 9876543,
      maxBytes: 268435456,
      connections: 4,
      hits: 120,
      misses: 7,
      evictions: 0,
      aof: false,
    },
  },
  pendingDispatch: 2,
  dispatchDelaySeconds: 0,
  dispatchThresholdSeconds: 60,
  recentActiveUsers: 1,
  web: {
    online: true,
    process: { averageCpuCores: 0.03, rssBytes: 125829120 },
  },
  postgres: { online: true, latencyMs: 1, sizeBytes: 1048576 },
  caddy: { online: true, responses: null },
  worker: {
    online: true,
    lastHeartbeatAt: "2026-03-01T00:00:00.000Z",
    heartbeats: [],
  },
  storage: [],
  rootDiskFreeBytes: 1073741824,
  counts: {
    queued: 0,
    running: 0,
    failed: 0,
    manualReview: 0,
    deleteFailed: 0,
  },
};

const job: AdminJob = adminJobSchema.parse({
  id: "job-1",
  type: jobTypeSchema.enum.publish_video,
  status: jobStatusSchema.enum.failed,
  payload: { publishRecordId: "record-1" },
  dedupeKey: null,
  attempts: 1,
  maxAttempts: 3,
  runAt: "2026-03-01T00:00:00.000Z",
  lockedAt: null,
  lockedUntil: null,
  lockedBy: "private",
  lastError: "private",
  createdAt: "2026-03-01T00:00:00.000Z",
});

it("has a default overview, four ordered sections and no obsolete routes", () => {
  expect(sections).toEqual(["users", "storage", "logs", "settings"]);
  for (const key of sections) expect(parseAdminTab(key)).toBe(key);
  for (const key of [
    null,
    "unknown",
    "metrics",
    "ops",
    "system-runtime",
    "alerts-audit",
    "ai-smtp",
    "site",
  ])
    expect(parseAdminTab(key)).toBeNull();
});
it("distinguishes missing checks, cache degradation and critical outages", () => {
  const data = adminHealthSchema.parse(health);
  data.worker.online = true;
  expect(serviceState()).toBe("unknown");
  expect(serviceState(data)).toBe("allOnline");
  data.redis.cache.online = false;
  expect(serviceState(data)).toBe("slow");
  for (const service of [
    data.web,
    data.postgres,
    data.worker,
    data.caddy,
    data.redis.core,
  ]) {
    service.online = false;
    expect(serviceState(data)).toBe("degraded");
    service.online = true;
  }
});
it("only exports diagnostic fields, never payloads, errors or locks", () => {
  const parsed = adminJobSchema.parse(job);
  const { id, type, status, attempts, maxAttempts, runAt } = parsed;
  expect(
    JSON.parse(
      safeJobDetails({
        ...parsed,
        lockedBy: "private",
        lastError: "private",
        payload: { userId: "private" },
      }),
    ),
  ).toEqual({ id, type, status, attempts, maxAttempts, runAt });
});

it("checks overdue dispatch against enabled thresholds only", () => {
  const data = adminHealthSchema.parse(health);
  data.worker.online = true;
  data.dispatchThresholdSeconds = 60;
  for (const delay of [null, 0, 59, 60, 61]) {
    data.dispatchDelaySeconds = delay;
    expect(serviceState(data)).toBe(
      delay !== null && delay >= 60 ? "degraded" : "allOnline",
    );
  }
  data.dispatchThresholdSeconds = null;
  expect(serviceState(data)).toBe("allOnline");
});
it("restricts offline counts to available Redis instances", () => {
  for (const offlineInstances of [0, 1, 2, 3]) {
    expect(
      alertInputSchema.safeParse({
        enabled: true,
        threshold: { offlineInstances },
        cooldownSeconds: 900,
      }).success,
    ).toBe([1, 2].includes(offlineInstances));
  }
});

it("maps only known codes to remediation and never recommends replay for unknown results", () => {
  expect(
    diagnosticAdvice(
      incidentCode(WORKER_FAILURE_CODES.PUBLICATION_RESULT_UNKNOWN),
    ),
  ).toBe("review");
  expect(
    diagnosticAdvice(
      incidentCode(WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED),
    ),
  ).toBe("auth");
  expect(diagnosticAdvice(incidentCode(ERROR_CODES.QUEUE_UNAVAILABLE))).toBe(
    "queue",
  );
  expect(
    diagnosticAdvice(incidentCode(ERROR_CODES.STORAGE_NODE_UNAVAILABLE)),
  ).toBe("storage");
  expect(diagnosticAdvice(incidentCode(ERROR_CODES.RATE_LIMITED))).toBe(
    "quota",
  );
  expect(
    diagnosticAdvice(incidentCode(WORKER_FAILURE_CODES.VIDEO_DUPLICATE)),
  ).toBe("content");
  expect(incidentCode("private text")).toBeNull();
  expect(
    diagnosticAdvice(incidentCode(`text ${ERROR_CODES.RATE_LIMITED}`)),
  ).toBe("unknown");
});
