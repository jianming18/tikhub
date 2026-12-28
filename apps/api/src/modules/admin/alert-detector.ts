import { randomUUID } from "node:crypto";
import {
  type Db,
  adminAlertEvents as events,
  jobs,
  mediaFiles,
  r2Fresh,
  r2SampleFields,
  recordMetricEvents,
  adminStorageMetricsDaily as storageDaily,
  storageNodes,
  adminAlertSubscriptions as subscriptions,
  users,
  workerHeartbeats,
} from "@tikhub/db";
import { type AppRedis, redisHealth } from "@tikhub/redis";
import {
  type AdminAlertType,
  adminAlertTypeSchema,
  alertThresholdKeys,
  jobStatusSchema,
  mediaFileStatusSchema,
  notificationStatusSchema,
  platformSchema,
  redisAlertSubjectSchema,
  storageNodeStatusSchema,
  userRoleSchema,
  utcDay,
  type webhookProcessingSchema,
  workerHeartbeatStatusSchema,
} from "@tikhub/shared";
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import type { z } from "zod";

type Observation = { key: string; value: bigint };
const delivery = notificationStatusSchema.enum;
const types = adminAlertTypeSchema.enum;
const probePeriodMs = 60_000;

export type AlertDetectorDeps = {
  flushRequestSamples: (db: Db, now: Date) => Promise<void>;
  authLimitCount: (db: Db, now: Date) => Promise<number | null>;
  webhookProcessing: (
    db: Db,
    now: Date,
  ) => Promise<z.output<typeof webhookProcessingSchema> | null>;
  redis: () => AppRedis;
};

export async function reconcileAlerts(
  db: Db,
  subscription: Pick<
    typeof subscriptions.$inferSelect,
    "adminUserId" | "alertType"
  >,
  observations: Observation[],
  now: Date,
) {
  const { adminUserId, alertType } = subscription;
  const owner = and(
    eq(events.adminUserId, adminUserId),
    eq(events.alertType, alertType),
  );
  await db.transaction(async (tx) => {
    const [config] = await tx
      .select({ config: subscriptions })
      .from(subscriptions)
      .innerJoin(
        users,
        and(
          eq(users.id, subscriptions.adminUserId),
          eq(users.role, userRoleSchema.enum.admin),
        ),
      )
      .where(
        and(
          eq(subscriptions.adminUserId, adminUserId),
          eq(subscriptions.alertType, alertType),
        ),
      )
      .for("update", { of: subscriptions });
    if (!config) return;
    const { enabled, threshold, cooldownSeconds } = config.config;
    const minimum = threshold[alertThresholdKeys[alertType]];
    // Use the locked subscription so a threshold change cannot split a combined alert.
    const readings =
      alertType === types.redis_unavailable && minimum === 2
        ? [
            {
              key: redisAlertSubjectSchema.enum["redis-both"],
              value: BigInt(observations.length),
            },
          ]
        : observations;
    const active = new Map(
      (enabled && minimum !== undefined ? readings : [])
        .filter(({ value }) => value >= BigInt(minimum))
        .map((row) => [row.key, row.value]),
    );
    const open = await tx
      .select({ id: events.id, subjectKey: events.subjectKey })
      .from(events)
      .where(and(owner, isNull(events.resolvedAt)));
    const recovered = open
      .filter(({ subjectKey }) => !active.has(subjectKey))
      .map(({ id }) => id);
    if (recovered.length)
      await tx
        .update(events)
        .set({ resolvedAt: now })
        .where(inArray(events.id, recovered));
    for (const { subjectKey } of open) active.delete(subjectKey);
    for (const [subjectKey, observedValue] of active) {
      const [recent] = await tx
        .select({ triggeredAt: events.triggeredAt })
        .from(events)
        .where(
          and(
            owner,
            eq(events.subjectKey, subjectKey),
            gte(
              events.triggeredAt,
              new Date(now.getTime() - cooldownSeconds * 1000),
            ),
          ),
        )
        .orderBy(desc(events.triggeredAt))
        .limit(1);
      if (!recent)
        await tx.insert(events).values({
          id: randomUUID(),
          adminUserId,
          alertType,
          subjectKey,
          observedValue,
          thresholdSnapshot: threshold,
          triggeredAt: now,
          deliveryUpdatedAt: now,
          deliveryStatus: delivery.pending,
        });
    }
  });
}

async function consecutiveFailures(
  db: Db,
  metric: "storage_probe" | "cleanup_result",
  subjects: string[],
) {
  if (!subjects.length) return [];
  const { rows } = await db.execute<{ key: string; total: string }>(sql`
    select failures.dimension_key key, count(*)::text total from admin_metric_events failures
    where failures.metric = ${metric} and failures.value = 1
      and failures.dimension_key in (${sql.join(
        subjects.map((key) => sql`${key}`),
        sql`,`,
      )})
      and failures.occurred_at > coalesce((
        select max(success.occurred_at) from admin_metric_events success
        where success.metric = failures.metric and success.dimension_key = failures.dimension_key and success.value = 0
      ), '-infinity'::timestamptz)
    group by failures.dimension_key
  `);
  return rows.map(({ key, total }) => ({ key, value: BigInt(total) }));
}

export async function scanAdminAlerts(
  db: Db,
  now: Date,
  deps: AlertDetectorDeps,
) {
  await deps.flushRequestSamples(db, now);
  const configured = await db
    .select({
      adminUserId: subscriptions.adminUserId,
      alertType: subscriptions.alertType,
      enabled: subscriptions.enabled,
      updatedAt: subscriptions.updatedAt,
    })
    .from(subscriptions);
  const check = (type: AdminAlertType) =>
    configured.some((row) => row.alertType === type && row.enabled);
  // Sample only the health and accounting fields. Alerts never need storage credentials.
  const n = storageNodes;
  const nodes = await db
    .select({
      id: n.id,
      status: n.status,
      usedBytes: n.usedBytes,
      ...r2SampleFields,
    })
    .from(n);
  const timeBucket = Math.floor(now.getTime() / probePeriodMs);
  // A time-bucket key deduplicates persisted samples across Web replicas.
  await db.transaction(async (tx) => {
    await recordMetricEvents(tx, [
      {
        metric: "upload_coverage",
        eventKey: "start",
        dimensionKey: "web",
        occurredAt: now,
        value: 1n,
      },
      {
        metric: "coverage",
        eventKey: String(timeBucket),
        dimensionKey: "web",
        occurredAt: now,
        value: 1n,
      },
    ]);
    if (nodes.length)
      await tx
        .insert(storageDaily)
        .values(
          nodes.map((node) => ({
            metricDate: utcDay(now),
            storageNodeId: node.id,
            usedBytes: node.usedBytes,
            collectedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [storageDaily.metricDate, storageDaily.storageNodeId],
          set: {
            usedBytes: sql`excluded.used_bytes`,
            collectedAt: sql`excluded.collected_at`,
          },
          setWhere: sql`excluded.collected_at > ${storageDaily.collectedAt}`,
        });
  });
  const healthyNodes = nodes.filter(
    ({ status }) => status !== storageNodeStatusSchema.enum.disabled,
  );
  // The worker already checks S3 under the account budget. Web replicas sample its result locally.
  if (check(types.storage_unhealthy) && healthyNodes.length) {
    await recordMetricEvents(
      db,
      healthyNodes.map((node) => ({
        metric: "storage_probe",
        eventKey: `${node.id}:${timeBucket}`,
        dimensionKey: node.id,
        occurredAt: now,
        value: r2Fresh(node, now.getTime()) ? 0n : 1n,
      })),
    );
  }
  const observations = new Map<AdminAlertType, Observation[]>();
  if (check(types.auth_rate_limited)) {
    const value = await deps.authLimitCount(db, now);
    if (value !== null)
      observations.set(types.auth_rate_limited, [
        { key: "auth", value: BigInt(value) },
      ]);
  }
  if (check(types.webhook_signature_failed)) {
    const window = await deps.webhookProcessing(db, now);
    if (window)
      observations.set(
        types.webhook_signature_failed,
        platformSchema.options.map((key) => ({
          key,
          value: BigInt(window.platforms[key].counts.invalidSignature),
        })),
      );
  }
  let lastWorkerHeartbeat: Date | undefined;
  if (check(types.worker_offline)) {
    const [heartbeat] = await db
      .select({ at: workerHeartbeats.lastHeartbeatAt })
      .from(workerHeartbeats)
      .where(
        eq(workerHeartbeats.status, workerHeartbeatStatusSchema.enum.running),
      )
      .orderBy(desc(workerHeartbeats.lastHeartbeatAt))
      .limit(1);
    if (heartbeat) lastWorkerHeartbeat = heartbeat.at;
    else {
      const [last] = await db
        .select({ at: workerHeartbeats.lastHeartbeatAt })
        .from(workerHeartbeats)
        .orderBy(desc(workerHeartbeats.lastHeartbeatAt))
        .limit(1);
      lastWorkerHeartbeat = last?.at;
    }
  }
  if (check(types.redis_unavailable)) {
    const { core, cache } = deps.redis();
    const [coreState, cacheState] = await Promise.all([
      redisHealth(core),
      redisHealth(cache),
    ]);
    const offline: Observation[] = [];
    const subjects = redisAlertSubjectSchema.enum;
    if (!coreState.online)
      offline.push({ key: subjects["redis-core"], value: 1n });
    if (!cacheState.online)
      offline.push({ key: subjects["redis-cache"], value: 1n });
    observations.set(types.redis_unavailable, offline);
  }
  if (check(types.outbox_backlog)) {
    const [oldest] = await db
      .select({ time: jobs.runAt })
      .from(jobs)
      .where(
        and(
          eq(jobs.status, jobStatusSchema.enum.queued),
          lte(jobs.runAt, now),
          sql`${jobs.dispatchedAt} is null`,
        ),
      )
      .orderBy(jobs.runAt)
      .limit(1);
    observations.set(types.outbox_backlog, [
      {
        key: "outbox",
        value: oldest
          ? BigInt(Math.floor((now.getTime() - oldest.time.getTime()) / 1000))
          : 0n,
      },
    ]);
  }
  if (check(types.queue_backlog)) {
    const [{ total }] = await db
      .select({ total: count() })
      .from(jobs)
      .where(
        and(eq(jobs.status, jobStatusSchema.enum.queued), lte(jobs.runAt, now)),
      );
    observations.set(types.queue_backlog, [
      { key: "queue", value: BigInt(total) },
    ]);
  }
  if (check(types.storage_unhealthy))
    observations.set(
      types.storage_unhealthy,
      await consecutiveFailures(
        db,
        "storage_probe",
        healthyNodes.map(({ id }) => id),
      ),
    );
  if (check(types.cleanup_consecutive_failures)) {
    const pending = await db
      .select({ id: mediaFiles.id })
      .from(mediaFiles)
      .where(
        and(
          inArray(mediaFiles.status, [
            mediaFileStatusSchema.enum.deleting,
            mediaFileStatusSchema.enum.delete_failed,
          ]),
        ),
      );
    observations.set(
      types.cleanup_consecutive_failures,
      await consecutiveFailures(
        db,
        "cleanup_result",
        pending.map(({ id }) => id),
      ),
    );
  }
  for (const config of configured) {
    if (config.enabled && config.alertType === types.worker_offline) {
      const since = lastWorkerHeartbeat ?? config.updatedAt;
      const seconds = Math.max(
        0,
        Math.floor((now.getTime() - since.getTime()) / 1000),
      );
      observations.set(types.worker_offline, [
        { key: "worker", value: BigInt(seconds) },
      ]);
    }
    // Missing coverage cannot establish recovery.
    if (
      config.enabled &&
      (config.alertType === types.auth_rate_limited ||
        config.alertType === types.webhook_signature_failed) &&
      !observations.has(config.alertType)
    )
      continue;
    await reconcileAlerts(
      db,
      config,
      config.enabled ? (observations.get(config.alertType) ?? []) : [],
      now,
    );
  }
}
