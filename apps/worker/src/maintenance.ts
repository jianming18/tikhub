import {
  adminAlertEvents,
  adminAuditLogs,
  authorizationCheckRetrySql,
  type Db,
  deleteHourlyViewsBefore,
  enqueue,
  expireYoutubeRevocations,
  hourlyViewsKey,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  noOpenPublications,
  platformRequests,
  publishRecords,
  queueMediaCleanup,
  socialAccounts,
  syncKey,
  systemSettings,
  users,
  webErrors,
} from "@tikhub/db";
import {
  mediaFileStatusSchema,
  platformSchema,
  RECOMMENDED_RUNTIME_SETTINGS,
  resolveScheduler,
  type SchedulerEnvDefaults,
  socialAccountStatusSchema,
  storagePolicySchema,
  userStatusSchema,
  utcHour,
} from "@tikhub/shared";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { recoverLeases } from "./job-registry.js";

import { scanR2 } from "./r2.js";

type Settings = Awaited<ReturnType<typeof readScheduler>>;
const media = mediaFileStatusSchema.enum;

export async function readScheduler(db: Db, env: SchedulerEnvDefaults) {
  const [row] = await db
    .select({ settings: systemSettings.valueJson })
    .from(systemSettings)
    .where(eq(systemSettings.key, "scheduler"));
  return resolveScheduler(row?.settings, env);
}

export async function maintain(db: Db, settings: Settings) {
  await recoverLeases(db);
  await scanR2(db);
  await expireYoutubeRevocations(db);
  await db.transaction(async (tx) => {
    const [policy] = await tx
      .select({ value: systemSettings.valueJson })
      .from(systemSettings)
      .where(eq(systemSettings.key, "storage_policy"));
    const days = storagePolicySchema.shape.unpublishedRetentionDays
      .catch(RECOMMENDED_RUNTIME_SETTINGS.unpublishedRetentionDays)
      .parse(policy?.value.unpublishedCleanupAfterDays);
    const eligible = or(
      and(
        sql`${mediaFiles.deleteAfterAt} <= now()`,
        noOpenPublications(tx, "retention"),
      ),
      and(
        sql`${mediaFiles.coverForId} is null`,
        sql`${mediaFiles.createdAt} <= now() - make_interval(days => ${days})`,
        sql`not exists (${tx.select({ id: publishRecords.id }).from(publishRecords).where(eq(publishRecords.mediaFileId, mediaFiles.id))})`,
      ),
    );
    const files = await tx
      .select()
      .from(mediaFiles)
      .where(
        or(
          and(
            eq(mediaFiles.status, media.pending_upload),
            sql`${mediaFiles.expiresAt} <= now()`,
          ),
          and(eq(mediaFiles.status, media.ready), eligible),
        ),
      )
      .orderBy(mediaFiles.storageNodeId, mediaFiles.id)
      .limit(100)
      .for("update", { skipLocked: true });
    for (const file of files) {
      // A publication creator locks its media row before inserting a reference. Recheck after acquiring the media lock.
      if (
        file.status === media.ready &&
        !(
          await tx
            .select({ id: mediaFiles.id })
            .from(mediaFiles)
            .where(and(eq(mediaFiles.id, file.id), eligible))
        ).length
      )
        continue;
      await queueMediaCleanup(tx, file);
    }
  });
  await db.transaction(async (tx) => {
    const accounts = await tx
      .select({ id: socialAccounts.id, userId: users.id })
      .from(socialAccounts)
      .innerJoin(users, eq(users.id, socialAccounts.userId))
      .where(
        and(
          eq(socialAccounts.paused, false),
          eq(socialAccounts.status, socialAccountStatusSchema.enum.active),
          eq(users.status, userStatusSchema.enum.active),
          sql`${users.lastActiveAt} >= now()-make_interval(days => ${settings.activeWindowDays})`,
          sql`${socialAccounts.nextSyncAt} <= now()`,
          sql`(${socialAccounts.lastSyncedAt} is null or ${socialAccounts.lastSyncedAt} <= now() - make_interval(hours => ${settings.syncCooldownHours}))`,
          sql`not exists (${tx
            .select({ id: jobs.id })
            .from(jobs)
            .where(
              and(
                eq(
                  jobs.dedupeKey,
                  sql`'sync:account:' || ${socialAccounts.id}`,
                ),
                inArray(jobs.status, [jobState.running, jobState.queued]),
              ),
            )})`,
        ),
      )
      .orderBy(socialAccounts.nextSyncAt)
      .limit(100)
      .for("update", { of: users, skipLocked: true });
    for (const { id, userId } of accounts)
      await enqueue(tx, {
        type: jobType.sync_account,
        dedupeKey: syncKey(id),
        payload: { socialAccountId: id, userId },
      });
  });
  await queueAuthorizationChecks(db, settings.activeWindowDays);
  await queueHourlyViews(db);
  await deleteHourlyViewsBefore(db, new Date(Date.now() - 15 * 86_400_000));
  return pruneAdminLogs(db);
}

// Measure live row bytes, excluding indexes, dead tuples and active tasks.
export async function pruneAdminLogs(db: Db, limit = 50_000_000) {
  const key = "log_pressure";
  const sources = [
    { table: webErrors, at: sql`occurred_at`, eligible: sql`true` },
    { table: adminAlertEvents, at: sql`triggered_at`, eligible: sql`true` },
    { table: adminAuditLogs, at: sql`created_at`, eligible: sql`true` },
    { table: platformRequests, at: sql`occurred_at`, eligible: sql`true` },
    {
      table: jobs,
      at: sql`updated_at`,
      eligible: sql`status in (${jobState.succeeded},${jobState.failed},${jobState.cancelled})`,
    },
  ];
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    const [state] = await tx
      .select({ value: systemSettings.valueJson })
      .from(systemSettings)
      .where(eq(systemSettings.key, key));
    const active = state?.value.active === true;
    const usage = await tx.execute(
      sql`select ${sql.join(
        sources.map(
          ({ table, eligible }) =>
            sql`(select coalesce(sum(pg_column_size(t)),0) from ${table} t where ${eligible})`,
        ),
        sql` + `,
      )} as bytes`,
    );
    let bytes = Number(usage.rows[0].bytes);
    const target = Math.floor(limit * 0.05);
    const pressure = active || bytes >= limit;
    // Lock each source's oldest candidates before merging so retries cannot race deletion.
    const branches = sources.map(
      ({ table, at, eligible }, index) => sql`select * from (
        select ${index}::int as source, id, ${at} as logged_at, pg_column_size(t) as size
        from ${table} t where ${eligible} and (${pressure && bytes > target} or ${at} < now() - interval '3 days')
        order by ${at}, id limit 1000 for update skip locked
      ) locked_rows`,
    );
    const candidates = await tx.execute<{
      id: string;
      size: number;
      expired: boolean;
      source: number;
    }>(sql`
      select *, logged_at < now() - interval '3 days' as expired
      from (${sql.join(branches, sql` union all `)}) candidates
      order by logged_at, source, id limit 1000`);
    const ids = sources.map((): string[] => []);
    let deletedLogs = 0;
    for (const row of candidates.rows) {
      if (!row.expired && (!pressure || bytes <= target)) break;
      ids[row.source].push(row.id);
      bytes -= row.size;
      deletedLogs++;
    }
    for (const [index, { table }] of sources.entries()) {
      if (ids[index].length)
        await tx.delete(table).where(inArray(table.id, ids[index]));
    }
    const pending = pressure && bytes > target;
    if (active !== pending) {
      const valueJson = { active: pending };
      await tx
        .insert(systemSettings)
        .values({ key, valueJson })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { valueJson, updatedAt: new Date() },
        });
    }
    return { deletedLogs };
  });
}

async function queueHourlyViews(db: Db) {
  const hour = utcHour();
  await db.transaction(async (tx) => {
    const accounts = await tx
      .select({ id: socialAccounts.id, userId: users.id })
      .from(socialAccounts)
      .innerJoin(users, eq(users.id, socialAccounts.userId))
      .where(
        and(
          eq(socialAccounts.paused, false),
          eq(socialAccounts.status, socialAccountStatusSchema.enum.active),
          eq(users.status, userStatusSchema.enum.active),
          sql`not exists (${tx
            .select({ id: jobs.id })
            .from(jobs)
            .where(
              sql`${jobs.dedupeKey} = 'hourly_views:' || ${socialAccounts.id} || ':' || ${hour}`,
            )}) `,
        ),
      )
      .orderBy(socialAccounts.id)
      .limit(200)
      .for("update", { of: socialAccounts, skipLocked: true });
    for (const { id, userId } of accounts)
      await enqueue(tx, {
        type: jobType.refresh_hourly_views,
        dedupeKey: hourlyViewsKey(id, hour),
        payload: { socialAccountId: id, userId, hour },
      });
  });
}

// Inactive accounts must not accumulate background metrics. Use the same key as a normal sync to serialize authorization checks.
async function queueAuthorizationChecks(db: Db, activeDays: number) {
  const a = socialAccounts;
  await db.transaction(async (tx) => {
    const due = await tx
      .select({ id: a.id, userId: a.userId })
      .from(a)
      .innerJoin(users, eq(users.id, a.userId))
      .where(
        and(
          eq(a.status, socialAccountStatusSchema.enum.active),
          sql`${a.nextAuthorizationCheckAt} <= now()`,
          or(
            eq(a.platform, platformSchema.enum.youtube),
            and(
              eq(users.status, userStatusSchema.enum.active),
              or(
                eq(a.paused, true),
                sql`(${users.lastActiveAt} is null or ${users.lastActiveAt} < now()-make_interval(days => ${activeDays}))`,
              ),
              sql`(${a.lastSyncedAt} is null or ${a.lastSyncedAt} < now()-interval '24 days')`,
            ),
          ),
        ),
      )
      .orderBy(a.nextAuthorizationCheckAt)
      .limit(100)
      .for("update", { of: a, skipLocked: true });
    for (const { id, userId } of due) {
      await enqueue(tx, {
        type: jobType.sync_account,
        dedupeKey: syncKey(id),
        payload: { socialAccountId: id, userId, authorizationOnly: true },
      });
      // Bound retries even when the previous check exhausted its queue attempts.
      await tx
        .update(a)
        .set({ nextAuthorizationCheckAt: authorizationCheckRetrySql() })
        .where(eq(a.id, id));
    }
  });
}
