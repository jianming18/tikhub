import {
  adminHealthSchema,
  adminJobSchema,
  alertInputSchema,
  ERROR_CODES,
  incidentCode,
  jobStatusSchema,
  userRoleSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { getHealth, getJobs } from "../../mocks/client";
import { parseAdminTab, sections } from "./admin-sections";
import {
  diagnosticAdvice,
  safeJobDetails,
  serviceState,
} from "./service-state";

const actor = { userId: "user-alex", role: userRoleSchema.enum.admin };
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
it("distinguishes missing checks, cache degradation and critical outages", async () => {
  const result = await getHealth(actor);
  if (!result.ok) throw Error("Missing health response");
  const data = adminHealthSchema.parse(result.data);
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
it("only exports diagnostic fields, never payloads, errors or locks", async () => {
  const result = await getJobs(actor, {
    page: 1,
    pageSize: 1,
    status: jobStatusSchema.enum.failed,
  });
  if (!result.ok) throw Error("Missing failed task");
  const job = adminJobSchema.parse(result.data.items[0]);
  const { id, type, status, attempts, maxAttempts, runAt } = job;
  expect(
    JSON.parse(
      safeJobDetails({
        ...job,
        lockedBy: "private",
        lastError: "private",
        payload: { userId: "private" },
      }),
    ),
  ).toEqual({ id, type, status, attempts, maxAttempts, runAt });
});

it("checks overdue dispatch against enabled thresholds only", async () => {
  const result = await getHealth(actor);
  if (!result.ok) throw Error("Missing health response");
  const data = adminHealthSchema.parse(result.data);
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
