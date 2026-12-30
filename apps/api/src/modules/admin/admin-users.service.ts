import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  escapeLike,
  jobState,
  jobs,
  jobType,
  pageUsage,
  paginate,
  publishRecords,
  quotaTiers,
  scheduleMediaRetention,
  socialAccounts,
  type Transaction,
  userStorageTotals,
  users,
} from "@tikhub/db";
import { invalidate } from "@tikhub/redis";
import {
  type AdminUsersQuery,
  type AdminUserUpdate,
  ApiFailure,
  adminQuotaTierSchema,
  adminUserSchema,
  adminUserSortSchema,
  ERROR_CODES,
  publishStatusSchema,
  type QuotaTierInput,
  quotaTierInputSchema,
  userRoleSchema,
  userStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { and, asc, count, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { RedisService } from "../../common/redis.service.js";
import { AccountCleanupService } from "../accounts/account-cleanup.service.js";
import { DeviceSessionsService } from "../auth/device-sessions.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { found } from "./found.js";

function tierView(tier: typeof quotaTiers.$inferSelect) {
  return {
    ...tier,
    maxFileSizeBytes: Number(tier.maxFileSizeBytes),
    maxStorageBytes: Number(tier.maxStorageBytes),
  };
}

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly audit: AdminAuditService,
    private readonly sessions: DeviceSessionsService,
    private readonly cleanup: AccountCleanupService,
    private readonly redis: RedisService,
    private readonly logger: LoggerService,
  ) {}

  async listUsers(query: AdminUsersQuery) {
    const db = this.database.getDb();
    const filter = and(
      query.status ? eq(users.status, query.status) : undefined,
      query.tierId ? eq(users.tierId, query.tierId) : undefined,
      query.email
        ? ilike(users.email, `%${escapeLike(query.email)}%`)
        : undefined,
    );
    const sort = adminUserSortSchema.enum;
    const bySize =
      query.sort === sort.mostStorage || query.sort === sort.leastStorage;
    const storage = userStorageTotals(db);
    const bytes = sql`coalesce(${storage.bytes}, 0)`;
    const order = bySize
      ? query.sort === sort.leastStorage
        ? asc(bytes)
        : desc(bytes)
      : query.sort === sort.oldest
        ? asc(users.createdAt)
        : desc(users.createdAt);
    const base = db
      .select({ user: users, tier: quotaTiers })
      .from(users)
      .leftJoin(quotaTiers, eq(users.tierId, quotaTiers.id));
    const listing = bySize
      ? base.leftJoin(storage, eq(users.id, storage.userId))
      : base;
    const [[{ total }], rows] = await Promise.all([
      db.select({ total: count() }).from(users).where(filter),
      listing
        .where(filter)
        .orderBy(order, users.id)
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
    ]);
    const usage = await pageUsage(
      db,
      rows.map(({ user }) => user.id),
      utcDay(),
    );
    return paginate(
      rows.map(({ user, tier }) =>
        adminUserSchema.parse({
          ...user,
          createdAt: user.createdAt.toISOString(),
          quotaTier: tier ? tierView(tier) : null,
          usage: usage(user.id),
        }),
      ),
      total,
      query,
    );
  }

  private async lockOrdinaryUser(tx: Transaction, id: string) {
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, id))
      .for("update");
    if (found(user).role === userRoleSchema.enum.admin)
      throw new ApiFailure(
        ERROR_CODES.CANNOT_MODIFY_ADMIN,
        "Administrator cannot be modified",
      );
  }

  async updateUser(id: string, input: AdminUserUpdate, actorId?: string) {
    const removed = await this.database.getDb().transaction(async (tx) => {
      await this.lockOrdinaryUser(tx, id);
      if (input.tierId)
        found(
          (
            await tx
              .select()
              .from(quotaTiers)
              .where(eq(quotaTiers.id, input.tierId))
              .for("key share")
          )[0],
        );
      const now = new Date();
      let revoked: { token: string }[] = [];
      if (input.status === userStatusSchema.enum.disabled) {
        revoked = await this.sessions.revokeSessions(tx, id);
        const queued = publishStatusSchema.enum.queued;
        const records = tx
          .select({ id: publishRecords.id })
          .from(publishRecords)
          .where(
            and(
              eq(publishRecords.userId, id),
              eq(publishRecords.status, queued),
            ),
          );
        await tx
          .update(jobs)
          .set({ status: jobState.cancelled, updatedAt: now })
          .where(
            and(
              eq(jobs.status, jobState.queued),
              inArray(jobs.type, [
                jobType.publish_video,
                jobType.set_youtube_cover,
                jobType.sync_account,
                jobType.refresh_hourly_views,
              ]),
              sql`(${jobs.payload}->>'publishRecordId' in (${records}) or ${jobs.payload}->>'socialAccountId' in (${tx.select({ id: socialAccounts.id }).from(socialAccounts).where(eq(socialAccounts.userId, id))}))`,
            ),
          );
        const cancelled = await tx
          .update(publishRecords)
          .set({ status: publishStatusSchema.enum.cancelled, updatedAt: now })
          .where(
            and(
              eq(publishRecords.userId, id),
              eq(publishRecords.status, queued),
            ),
          )
          .returning({ mediaFileId: publishRecords.mediaFileId });
        for (const mediaId of [
          ...new Set(cancelled.map((row) => row.mediaFileId)),
        ].sort())
          await scheduleMediaRetention(tx, mediaId);
      }
      await tx
        .update(users)
        .set({ ...input, updatedAt: now })
        .where(eq(users.id, id));
      await this.audit.write(tx, actorId, "update_user", "user", id, input);
      return revoked;
    });
    await this.sessions.clearSessionCache(id, removed);
    return null;
  }

  private async invalidateAdminMetrics() {
    try {
      const { cache, prefix } = this.redis.getAppRedis();
      await invalidate(cache, prefix, "admin");
    } catch {
      // 删除已经提交，缓存失效失败时由 TTL 回收，不能让调用方重试删除。
      this.logger.warn(
        {},
        "Admin metrics cache invalidation failed after user deletion",
      );
    }
  }

  async deleteUser(id: string, actorId?: string) {
    const removed = await this.database.getDb().transaction(async (tx) => {
      await this.lockOrdinaryUser(tx, id);
      const revocations = await this.cleanup.removeAccountData(tx, id);
      const revoked = await this.sessions.revokeSessions(tx, id);
      await tx.delete(users).where(eq(users.id, id));
      await this.audit.write(tx, actorId, "delete_user", "user", id);
      return { revoked, revocations };
    });
    await Promise.all([
      this.invalidateAdminMetrics(),
      this.cleanup.requestRevocations(removed.revocations),
      this.sessions.clearSessionCache(id, removed.revoked),
    ]);
    return null;
  }

  private async tierWithUsage(tier: typeof quotaTiers.$inferSelect) {
    const [{ assignedUsers }] = await this.database
      .getDb()
      .select({ assignedUsers: count() })
      .from(users)
      .where(eq(users.tierId, tier.id));
    return adminQuotaTierSchema.parse({ ...tierView(tier), assignedUsers });
  }

  async listTiers() {
    const rows = await this.database
      .getDb()
      .select({ tier: quotaTiers, assignedUsers: count(users.id) })
      .from(quotaTiers)
      .leftJoin(users, eq(users.tierId, quotaTiers.id))
      .groupBy(quotaTiers.id)
      .orderBy(quotaTiers.name);
    return rows.map(({ tier, assignedUsers }) =>
      adminQuotaTierSchema.parse({ ...tierView(tier), assignedUsers }),
    );
  }

  async saveTier(
    input: Partial<QuotaTierInput>,
    id?: string,
    actorId?: string,
  ) {
    const tier = await this.database.getDb().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(524942)`);
      const existing = id
        ? found(
            (
              await tx.select().from(quotaTiers).where(eq(quotaTiers.id, id))
            )[0],
          )
        : undefined;
      if (existing?.isDefault && input.isDefault === false)
        throw new ApiFailure(
          ERROR_CODES.QUOTA_TIER_DEFAULT,
          "Select another default quota tier first",
        );
      // PATCH 只带变更字段，在同一把档位锁下校验合并结果，审计仍只记录请求字段。
      const merged = existing
        ? {
            name: existing.name,
            maxAccounts: existing.maxAccounts,
            maxDailyPublishes: existing.maxDailyPublishes,
            maxStorageBytes: Number(existing.maxStorageBytes),
            maxFileSizeBytes: Number(existing.maxFileSizeBytes),
            isDefault: existing.isDefault,
            ...input,
          }
        : input;
      const parsed = quotaTierInputSchema.safeParse(merged);
      if (!parsed.success)
        throw new ApiFailure(
          ERROR_CODES.VALIDATION_ERROR,
          "Invalid quota values",
        );
      const values = {
        ...parsed.data,
        maxStorageBytes: BigInt(parsed.data.maxStorageBytes),
        maxFileSizeBytes: BigInt(parsed.data.maxFileSizeBytes),
        updatedAt: new Date(),
      };
      if (input.isDefault)
        await tx
          .update(quotaTiers)
          .set({ isDefault: false })
          .where(eq(quotaTiers.isDefault, true));
      const [row] = existing
        ? await tx
            .update(quotaTiers)
            .set(values)
            .where(eq(quotaTiers.id, existing.id))
            .returning()
        : await tx
            .insert(quotaTiers)
            .values({ ...values, id: randomUUID() })
            .returning();
      await this.audit.write(
        tx,
        actorId,
        existing ? "update_quota_tier" : "create_quota_tier",
        "quota_tier",
        row.id,
        input,
      );
      return row;
    });
    return this.tierWithUsage(tier);
  }

  deleteTier(id: string, actorId?: string) {
    return this.database.getDb().transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(524942)`);
      const [tier] = await tx
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.id, id))
        .for("update");
      if (found(tier).isDefault)
        throw new ApiFailure(
          ERROR_CODES.QUOTA_TIER_DEFAULT,
          "Default quota tier cannot be deleted",
        );
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.tierId, id))
        .limit(1);
      if (user)
        throw new ApiFailure(
          ERROR_CODES.QUOTA_TIER_IN_USE,
          "Quota tier is assigned to users",
        );
      await tx.delete(quotaTiers).where(eq(quotaTiers.id, id));
      await this.audit.write(
        tx,
        actorId,
        "delete_quota_tier",
        "quota_tier",
        id,
      );
      return null;
    });
  }
}
