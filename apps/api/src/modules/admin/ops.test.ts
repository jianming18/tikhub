import { createDb } from "@tikhub/db";
import { adminHealthSchema } from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { AdminOpsService } from "./admin-ops.service.js";

afterEach(() => vi.restoreAllMocks());

function service(db: ReturnType<typeof createDb>) {
  return new AdminOpsService(
    { getDb: () => db } as never,
    {
      getAppRedis: () => ({
        core: { info: async () => "" },
        cache: { info: async () => "" },
      }),
    } as never,
    { caddyOnline: async () => false } as never,
    { gatewayResponses: () => null } as never,
  );
}

// Keep Drizzle's SQL generation and row decoding. Fail individual queries at the driver boundary.
async function probe(failure: RegExp) {
  const db = createDb("postgres://localhost/unused");
  const now = new Date().toISOString();
  const query = async ({ text }: { text: string }) => {
    if (failure.test(text)) throw new Error("private diagnostic");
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
  try {
    const result = await service(db).health("admin");
    expect(JSON.stringify(result)).not.toContain("private diagnostic");
    return adminHealthSchema.parse(result);
  } finally {
    await db.$client.end();
  }
}

it("keeps live workers and Postgres visible when size, dispatch and activity probes fail", async () => {
  const result = await probe(/pg_database_size|dispatched_at|last_active_at/);
  expect(result.postgres).toMatchObject({ online: true, sizeBytes: null });
  expect(result.worker.online).toBe(true);
  expect(result.worker.heartbeats.map((row) => row.workerId)).toEqual(["live"]);
  expect(result.pendingDispatch).toBeNull();
  expect(result.dispatchDelaySeconds).toBeNull();
  expect(result.recentActiveUsers).toBeNull();
  expect(result.counts).toMatchObject({ failed: 4, queued: 0, running: 0 });
});
it("isolates heartbeat and task aggregation failures from other statistics", async () => {
  const result = await probe(/worker_heartbeats|group by/);
  expect(result.worker.online).toBe(false);
  expect(result.postgres).toMatchObject({ online: true, sizeBytes: 2048 });
  expect(result.pendingDispatch).toBe(3);
  expect(result.counts).toMatchObject({
    queued: null,
    running: null,
    failed: null,
    manualReview: 3,
    deleteFailed: 3,
  });
});
it("reports a failed connectivity probe without discarding independent results", async () => {
  const result = await probe(/^select 1$/);
  expect(result.postgres).toMatchObject({ online: false, latencyMs: null });
  expect(result.worker.online).toBe(true);
  expect(result.recentActiveUsers).toBe(3);
});

it("isolates unavailable review and cleanup counts", async () => {
  expect((await probe(/publish_records/)).counts).toMatchObject({
    manualReview: null,
    deleteFailed: 3,
    failed: 4,
  });
  expect((await probe(/media_files/)).counts).toMatchObject({
    manualReview: 3,
    deleteFailed: null,
    failed: 4,
  });
});
