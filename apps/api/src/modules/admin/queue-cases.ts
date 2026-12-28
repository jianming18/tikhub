import {
  type Db,
  adminAlertEvents as events,
  jobs,
  adminAlertSubscriptions as subscriptions,
  workerHeartbeats,
} from "@tikhub/db";
import {
  adminAlertTypeSchema,
  adminHealthSchema,
  jobTypeSchema,
  redisAlertSubjectSchema,
  workerHeartbeatStatusSchema,
} from "@tikhub/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { expect } from "vitest";
import { reconcileAlerts } from "./alert-detector.js";

export async function queueCases(
  db: Db,
  api: (
    path: string,
    method?: string,
    cookie?: string,
    body?: object,
  ) => Promise<Response>,
  admin: string,
) {
  await monitorCases(db, admin, async () =>
    adminHealthSchema.parse(
      (await (await api("/api/admin/health")).json()).data,
    ),
  );
  const workers = workerHeartbeatStatusSchema.enum;
  const startedAt = new Date(Date.now() - 180000);
  const live = {
    workerId: admin,
    status: workers.running,
    startedAt,
    lastHeartbeatAt: new Date(Date.now() - 10000),
  };
  const stopped = Array.from({ length: 26 }, (_, i) => ({
    workerId: `${admin}-stopped-${i}`,
    status: workers.stopped,
    lastHeartbeatAt: new Date(),
    startedAt,
  }));
  await db.insert(workerHeartbeats).values([live, ...stopped]);
  const readHealth = async () =>
    adminHealthSchema.parse(
      (await (await api("/api/admin/health")).json()).data,
    ).worker;
  try {
    const health = await readHealth();
    expect(health.online).toBe(true);
    expect(health.heartbeats[0].workerId).toBe(admin);
    await db
      .update(workerHeartbeats)
      .set({ lastHeartbeatAt: new Date(Date.now() - 120000) })
      .where(eq(workerHeartbeats.workerId, admin));
    expect((await readHealth()).online).toBe(false);
  } finally {
    await db
      .delete(workerHeartbeats)
      .where(
        inArray(workerHeartbeats.workerId, [
          admin,
          ...stopped.map((row) => row.workerId),
        ]),
      );
  }
}

async function monitorCases(
  db: Db,
  adminUserId: string,
  health: () => Promise<import("@tikhub/shared").AdminHealth>,
) {
  const types = adminAlertTypeSchema.enum;
  const redis = { adminUserId, alertType: types.redis_unavailable };
  const defaults = { adminUserId, enabled: true, cooldownSeconds: 900 };
  const id = crypto.randomUUID();
  const where = and(
    eq(subscriptions.adminUserId, adminUserId),
    inArray(subscriptions.alertType, [
      types.outbox_backlog,
      types.redis_unavailable,
    ]),
  );
  await db.insert(subscriptions).values([
    {
      ...defaults,
      alertType: types.outbox_backlog,
      threshold: { seconds: 300 },
    },
    {
      ...defaults,
      alertType: types.redis_unavailable,
      threshold: { offlineInstances: 1 },
    },
  ]);
  try {
    const before = await health();
    expect(before.dispatchThresholdSeconds).toBe(300);
    await db.insert(jobs).values({
      id,
      type: jobTypeSchema.enum.sync_account,
      payload: {},
      runAt: new Date(Date.now() + 3600000),
    });
    const future = await health();
    expect(future.pendingDispatch).toBe((before.pendingDispatch ?? 0) + 1);
    expect(future.dispatchDelaySeconds).toBeLessThan(300);
    await db
      .update(jobs)
      .set({ runAt: new Date(Date.now() - 3600000) })
      .where(eq(jobs.id, id));
    expect((await health()).dispatchDelaySeconds).toBeGreaterThanOrEqual(3600);
    await db
      .update(jobs)
      .set({ dispatchedAt: new Date() })
      .where(eq(jobs.id, id));
    expect((await health()).dispatchDelaySeconds).toBeLessThan(300);
    const keys = redisAlertSubjectSchema.enum;
    const core = { key: keys["redis-core"], value: 1n };
    const cache = { key: keys["redis-cache"], value: 1n };
    const start = Date.now() - 3_600_000;
    const at = (seconds: number) => new Date(start + seconds * 1000);
    const check = async (
      seconds: number,
      samples: (typeof core | typeof cache)[],
    ) => {
      await reconcileAlerts(db, redis, samples, at(seconds));
      return db
        .select({ key: events.subjectKey, value: events.observedValue })
        .from(events)
        .where(
          and(
            eq(events.adminUserId, adminUserId),
            eq(events.alertType, redis.alertType),
            isNull(events.resolvedAt),
          ),
        )
        .orderBy(events.subjectKey);
    };
    expect(await check(0, [cache])).toEqual([cache]);
    expect(await check(10, [core, cache])).toEqual([cache, core]);
    expect(await check(20, [core])).toEqual([core]);
    // Cache 恢复后在冷却期内再次离线，Core 的原事件仍须保持未恢复。
    expect(await check(30, [core, cache])).toEqual([core]);
    expect(await check(901, [core, cache])).toEqual([cache, core]);
    expect(
      await db
        .select({
          key: events.subjectKey,
          triggeredAt: events.triggeredAt,
          resolvedAt: events.resolvedAt,
        })
        .from(events)
        .where(
          and(
            eq(events.adminUserId, adminUserId),
            eq(events.alertType, redis.alertType),
          ),
        )
        .orderBy(events.triggeredAt),
    ).toEqual([
      { key: cache.key, triggeredAt: at(0), resolvedAt: at(20) },
      { key: core.key, triggeredAt: at(10), resolvedAt: null },
      { key: cache.key, triggeredAt: at(901), resolvedAt: null },
    ]);
    await db
      .update(subscriptions)
      .set({ threshold: { offlineInstances: 2 } })
      .where(and(where, eq(subscriptions.alertType, redis.alertType)));
    expect(await check(910, [core])).toEqual([]);
    expect(await check(920, [core, cache])).toEqual([
      { key: keys["redis-both"], value: 2n },
    ]);
    expect(await check(930, [cache])).toEqual([]);
  } finally {
    await db.delete(jobs).where(eq(jobs.id, id));
    await db.delete(subscriptions).where(where);
  }
}
