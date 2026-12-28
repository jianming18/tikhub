import { createDb } from "@tikhub/db";
import { adminHealthSchema } from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { AdminOpsService } from "./admin-ops.service.js";

afterEach(() => vi.restoreAllMocks());

// Keep Drizzle's SQL generation and row decoding. Fail individual queries at the driver boundary.
async function probe(failure?: RegExp) {
  const db = createDb("postgres://localhost/unused");
  const now = new Date().toISOString();
  const query = async ({ text }: { text: string }) => {
    if (failure?.test(text)) throw new Error("private diagnostic");
    if (text.includes("pg_database_size")) return { rows: [{ bytes: "2048" }] };
    if (text.includes("worker_heartbeats"))
      return {
        rows: [
          ["invalid", "running", now, now, { publishConcurrency: -1 }],
          ["live", "running", now, now, {}],
        ],
      };
    if (text.includes("group by")) return { rows: [["failed", 4]] };
    if (text.includes("count(")) return { rows: [[3, 5]] };
    return { rows: [] };
  };
  Object.assign(db.$client, { query });
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const ops = new AdminOpsService(
    { getDb: () => db } as never,
    {
      getAppRedis: () => ({
        core: { info: async () => "" },
        cache: { info: async () => "" },
      }),
    } as never,
    { caddyOnline: async () => false } as never,
    { gatewayResponses: () => null } as never,
    logger as never,
  );
  try {
    return { result: await ops.health("admin"), logger };
  } catch (error) {
    return { error, logger };
  } finally {
    await db.$client.end();
  }
}

it("returns live worker, storage and task statistics when every query succeeds", async () => {
  const { result, logger } = await probe();
  if (!result) throw new Error("Expected health result");
  const health = adminHealthSchema.parse(result);
  expect(health.postgres).toMatchObject({ online: true, sizeBytes: 2048 });
  expect(health.postgres.latencyMs).toBeGreaterThanOrEqual(0);
  expect(health.worker.online).toBe(true);
  expect(health.worker.heartbeats.map((row) => row.workerId)).toEqual(["live"]);
  expect(health.pendingDispatch).toBe(3);
  expect(health.dispatchDelaySeconds).toBe(5);
  expect(health.recentActiveUsers).toBe(3);
  expect(health.counts).toEqual({
    queued: 0,
    running: 0,
    failed: 4,
    manualReview: 3,
    deleteFailed: 3,
  });
  expect(logger.error).not.toHaveBeenCalled();
  expect(logger.warn).toHaveBeenCalledWith(
    expect.objectContaining({ workerId: "invalid" }),
    "Ignoring invalid worker heartbeat",
  );
});

it.each([
  ["connectivity", /^select 1$/],
  ["database size", /pg_database_size/],
  ["dispatch", /dispatched_at/],
  ["activity", /last_active_at/],
  ["worker heartbeats", /worker_heartbeats/],
  ["task aggregation", /group by/],
  ["review count", /publish_records/],
  ["cleanup count", /media_files/],
])(
  "fails explicitly and logs the error when the %s query fails",
  async (_name, failure) => {
    const { result, error, logger } = await probe(failure);
    expect(result).toBeUndefined();
    expect(error).toBeInstanceOf(Error);
    expect((error as Error & { cause?: Error }).cause?.message).toBe(
      "private diagnostic",
    );
    expect(logger.error).toHaveBeenCalledWith(
      { err: error },
      "Admin health database query failed",
    );
  },
);
