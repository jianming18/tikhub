import { statfs } from "node:fs/promises";
import { Injectable } from "@nestjs/common";
import {
  jobState,
  jobs,
  mediaFiles,
  paginate,
  publishRecords,
  socialAccounts,
  storageNodes,
  adminAlertSubscriptions as subscriptions,
  users,
  workerHeartbeats,
} from "@tikhub/db";
import { redisHealth } from "@tikhub/redis";
import {
  type AdminHealth,
  adminAlertTypeSchema,
  adminJobSchema,
  type JobsQuery,
  jobTypeSchema,
  mediaFileStatusSchema,
  publishStatusSchema,
  RECOMMENDED_RUNTIME_SETTINGS,
  shiftDay,
  userRoleSchema,
  userStatusSchema,
  workerHeartbeatSchema,
  workerHeartbeatStatusSchema,
} from "@tikhub/shared";
import { processStats } from "@tikhub/shared/server";
import { and, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { RedisService } from "../../common/redis.service.js";
import { CaddyService } from "./caddy.service.js";
import { GatewayService } from "./gateway.service.js";

const media = mediaFileStatusSchema.enum;
const publication = publishStatusSchema.enum;

export function jobView(row: typeof jobs.$inferSelect) {
  return adminJobSchema.parse({
    ...row,
    payload: Object.fromEntries(
      Object.entries(row.payload).filter(
        ([key, value]) =>
          ((key === "nodeId" &&
            row.type === jobTypeSchema.enum.r2_usage_sync) ||
            [
              "userId",
              "socialAccountId",
              "publishRecordId",
              "mediaFileId",
            ].includes(key)) &&
          typeof value === "string",
      ),
    ),
    createdAt: row.createdAt.toISOString(),
    runAt: row.runAt.toISOString(),
    lockedAt: row.lockedAt?.toISOString() ?? null,
    lockedUntil: row.lockedUntil?.toISOString() ?? null,
  });
}

@Injectable()
export class AdminOpsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly caddy: CaddyService,
    private readonly gateway: GatewayService,
    private readonly logger: LoggerService,
  ) {}

  async listJobs(query: JobsQuery) {
    const db = this.database.getDb();
    const owner = sql<string>`coalesce(${jobs.payload}->>'userId', ${publishRecords.userId}, ${socialAccounts.userId}, ${mediaFiles.userId})`;
    const platform = sql<string>`coalesce(${publishRecords.platform},${socialAccounts.platform})`;
    const relation = and(
      query.platform ? eq(platform, query.platform) : undefined,
      query.userId ? eq(owner, query.userId) : undefined,
      query.email
        ? sql`strpos(lower(${users.email}),lower(${query.email})) > 0`
        : undefined,
    );
    const ids = db
      .select({ id: jobs.id })
      .from(jobs)
      .leftJoin(
        publishRecords,
        sql`${publishRecords.id} = ${jobs.payload}->>'publishRecordId'`,
      )
      .leftJoin(
        socialAccounts,
        sql`${socialAccounts.id} = ${jobs.payload}->>'socialAccountId'`,
      )
      .leftJoin(
        mediaFiles,
        sql`${mediaFiles.id} = ${jobs.payload}->>'mediaFileId'`,
      )
      .leftJoin(users, eq(users.id, owner))
      .where(relation);
    const filter = and(
      relation ? inArray(jobs.id, ids) : undefined,
      query.jobId ? eq(jobs.id, query.jobId) : undefined,
      query.type ? eq(jobs.type, query.type) : undefined,
      query.status ? eq(jobs.status, query.status) : undefined,
      query.runDate ? gte(jobs.runAt, new Date(query.runDate)) : undefined,
      query.runDate
        ? lt(jobs.runAt, new Date(shiftDay(query.runDate, 1)))
        : undefined,
    );
    const [[{ total }], rows] = await Promise.all([
      db.select({ total: count() }).from(jobs).where(filter),
      db
        .select()
        .from(jobs)
        .where(filter)
        .orderBy(desc(jobs.createdAt), jobs.id)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);
    return paginate(rows.map(jobView), total, query);
  }

  private async databaseHealth(
    adminId: string,
  ): Promise<
    Pick<
      AdminHealth,
      | "pendingDispatch"
      | "dispatchDelaySeconds"
      | "dispatchThresholdSeconds"
      | "recentActiveUsers"
      | "postgres"
      | "worker"
      | "storage"
      | "counts"
    >
  > {
    const db = this.database.getDb();
    const freshSince = new Date(Date.now() - 90_000);
    const start = performance.now();
    let results: [
      number,
      number,
      { pendingDispatch: number; dispatchDelaySeconds: number }[],
      { threshold: Record<string, number> }[],
      { recentActiveUsers: number }[],
      (typeof workerHeartbeats.$inferSelect)[],
      { id: string; name: string; usedBytes: number }[],
      { status: typeof jobs.$inferSelect.status; total: number }[],
      { manualReview: number }[],
      { deleteFailed: number }[],
    ];
    try {
      results = await Promise.all([
        // Measure the round trip independently of catalog permissions and aggregation cost.
        db
          .execute(sql`select 1`)
          .then(() => Math.round(performance.now() - start)),
        db
          .execute<{ bytes: string }>(
            sql`select pg_database_size(current_database()) as bytes`,
          )
          .then(({ rows }) => Number(rows[0].bytes)),
        db
          .select({
            pendingDispatch: count(),
            dispatchDelaySeconds:
              sql<number>`greatest(0, floor(extract(epoch from (now() - min(${jobs.runAt})))))`.mapWith(
                Number,
              ),
          })
          .from(jobs)
          .where(
            and(
              eq(jobs.status, jobState.queued),
              sql`${jobs.dispatchedAt} is null`,
            ),
          ),
        db
          .select({ threshold: subscriptions.threshold })
          .from(subscriptions)
          .where(
            and(
              eq(subscriptions.adminUserId, adminId),
              eq(
                subscriptions.alertType,
                adminAlertTypeSchema.enum.outbox_backlog,
              ),
              eq(subscriptions.enabled, true),
            ),
          ),
        db
          .select({ recentActiveUsers: count() })
          .from(users)
          .where(
            and(
              eq(users.role, userRoleSchema.enum.user),
              eq(users.status, userStatusSchema.enum.active),
              sql`${users.lastActiveAt} between now() - interval '15 minutes' and now()`,
            ),
          ),
        db
          .select()
          .from(workerHeartbeats)
          .orderBy(
            // Rank live workers before LIMIT so a rolling restart cannot hide the remaining consumers.
            desc(
              sql`(${workerHeartbeats.status} = ${workerHeartbeatStatusSchema.enum.running} and ${gte(workerHeartbeats.lastHeartbeatAt, freshSince)})`,
            ),
            desc(workerHeartbeats.lastHeartbeatAt),
            workerHeartbeats.workerId,
          )
          .limit(25),
        db
          .select({
            id: storageNodes.id,
            name: storageNodes.name,
            usedBytes: sql<number>`${storageNodes.usedBytes}`.mapWith(Number),
          })
          .from(storageNodes)
          .orderBy(storageNodes.name),
        db
          .select({ status: jobs.status, total: count() })
          .from(jobs)
          .groupBy(jobs.status),
        db
          .select({ manualReview: count() })
          .from(publishRecords)
          .where(eq(publishRecords.status, publication.manual_review)),
        db
          .select({ deleteFailed: count() })
          .from(mediaFiles)
          .where(eq(mediaFiles.status, media.delete_failed)),
      ]);
    } catch (err) {
      this.logger.error({ err }, "Admin health database query failed");
      throw err;
    }
    const [
      latencyMs,
      sizeBytes,
      [dispatch],
      [subscription],
      [activity],
      workers,
      storage,
      counts,
      [reviews],
      [cleanup],
    ] = results;
    const heartbeats = workers.flatMap((row) => {
      const parsed = workerHeartbeatSchema.safeParse({
        ...row,
        metadata: {
          publishConcurrency: RECOMMENDED_RUNTIME_SETTINGS.publishConcurrency,
          syncConcurrency: RECOMMENDED_RUNTIME_SETTINGS.syncConcurrency,
          cleanupConcurrency: RECOMMENDED_RUNTIME_SETTINGS.cleanupConcurrency,
          ...row.metadata,
        },
        startedAt: row.startedAt.toISOString(),
        lastHeartbeatAt: row.lastHeartbeatAt.toISOString(),
      });
      if (!parsed.success) {
        this.logger.warn(
          { workerId: row.workerId, issues: parsed.error.issues },
          "Ignoring invalid worker heartbeat",
        );
        return [];
      }
      return [parsed.data];
    });
    const latest = heartbeats[0];
    const totals = new Map(counts.map(({ status, total }) => [status, total]));
    const taskCount = (status: typeof jobs.$inferSelect.status) =>
      totals.get(status) ?? 0;
    return {
      pendingDispatch: dispatch.pendingDispatch,
      dispatchDelaySeconds: dispatch.dispatchDelaySeconds,
      dispatchThresholdSeconds: subscription?.threshold?.seconds ?? null,
      recentActiveUsers: activity.recentActiveUsers,
      postgres: { online: true, latencyMs, sizeBytes },
      worker: {
        online: Boolean(
          latest &&
            latest.status === workerHeartbeatStatusSchema.enum.running &&
            Date.parse(latest.lastHeartbeatAt) >= freshSince.getTime(),
        ),
        lastHeartbeatAt: latest?.lastHeartbeatAt ?? null,
        heartbeats,
      },
      storage,
      counts: {
        queued: taskCount(jobState.queued),
        running: taskCount(jobState.running),
        failed: taskCount(jobState.failed),
        manualReview: reviews.manualReview,
        deleteFailed: cleanup.deleteFailed,
      },
    };
  }

  async health(adminId: string): Promise<AdminHealth> {
    const { core, cache } = this.redis.getAppRedis();
    const [database, caddy, rootDiskFreeBytes, coreHealth, cacheHealth] =
      await Promise.all([
        this.databaseHealth(adminId),
        this.caddy.caddyOnline(),
        statfs("/").then(({ bavail, bsize }) => bavail * bsize),
        redisHealth(core),
        redisHealth(cache),
      ]);
    return {
      ...database,
      redis: { core: coreHealth, cache: cacheHealth },
      web: { online: true, process: processStats() },
      caddy: {
        online: caddy,
        responses: caddy ? this.gateway.gatewayResponses() : null,
      },
      rootDiskFreeBytes,
    };
  }
}
