import { randomUUID } from "node:crypto";
import {
  ApiFailure,
  type auditActionSchema,
  ERROR_CODES,
  mediaFileStatusSchema,
  type Platform,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { and, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { writeAdminAudit } from "./admin-audit.js";
import { type Db, getDb } from "./client.js";
import {
  enqueue,
  jobState,
  jobType,
  queueMediaCleanup,
  syncKey,
  type Transaction,
} from "./queue.js";
import { lockUser } from "./quota.js";
import {
  jobs,
  mediaFiles,
  publishRecords,
  socialAccounts,
} from "./schema/index.js";
import { detachAccounts } from "./youtube-revocation.js";

const state = socialAccountStatusSchema.enum;

type Account = typeof socialAccounts.$inferSelect;

export function nextAuthorizationCheckSql(platform: Platform) {
  return platform === platformSchema.enum.youtube
    ? sql`now()+interval '1 day'`
    : sql`now()+interval '25 days'`;
}

export function authorizationCheckRetrySql() {
  return sql`now()+interval '1 day'`;
}

export function queueSync(
  tx: Transaction,
  account: Account,
  now: Date,
  cooldownHours: number,
) {
  if (
    account.paused ||
    account.status !== state.active ||
    (account.lastSyncedAt &&
      now.getTime() - account.lastSyncedAt.getTime() <
        cooldownHours * 3_600_000)
  )
    return [];
  return enqueue(tx, {
    type: jobType.sync_account,
    dedupeKey: syncKey(account.id),
    payload: { socialAccountId: account.id, userId: account.userId },
    runAt: now,
  });
}

export function queueDueSync(
  owner: string,
  activeWindowDays: number,
  syncCooldownHours: number,
  db: Db = getDb(),
) {
  return db.transaction(async (tx) => {
    const user = await lockUser(tx, owner);
    const now = new Date();
    // A recent session lookup may have advanced last_active_at. Restrict on-demand
    // refresh to overdue accounts and let the job key arbitrate concurrent triggers.
    const cutoff = now.getTime() - activeWindowDays * 86_400_000;
    const inactive =
      !user.lastActiveAt || user.lastActiveAt.getTime() <= cutoff;
    const dueBefore = new Date(
      Math.min(
        now.getTime() - syncCooldownHours * 3_600_000,
        inactive ? now.getTime() : cutoff,
      ),
    );
    const accounts = await tx
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, owner),
          eq(socialAccounts.paused, false),
          eq(socialAccounts.status, state.active),
          or(
            isNull(socialAccounts.lastSyncedAt),
            lte(socialAccounts.lastSyncedAt, dueBefore),
          ),
        ),
      );
    if (accounts.length)
      await tx
        .insert(jobs)
        .values(
          accounts.map(({ id }) => ({
            id: randomUUID(),
            type: jobType.sync_account,
            dedupeKey: syncKey(id),
            payload: { socialAccountId: id, userId: owner },
            runAt: now,
          })),
        )
        .onConflictDoNothing();
  });
}

export async function lockAccountOwner(
  tx: Transaction,
  actorId: string,
  id: string,
  action: Extract<
    (typeof auditActionSchema.options)[number],
    `${string}_account`
  >,
) {
  const actor = await lockUser(tx, actorId);
  if (actor.role !== userRoleSchema.enum.admin) return actorId;
  const [target] = await tx
    .select({ owner: socialAccounts.userId })
    .from(socialAccounts)
    .where(eq(socialAccounts.id, id));
  if (!target)
    throw new ApiFailure(
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );
  if (target.owner !== actorId) await lockUser(tx, target.owner);
  await writeAdminAudit(tx, actorId, action, "social_account", id, {
    ownerId: target.owner,
  });
  return target.owner;
}

export async function removeAccountData(
  tx: Transaction,
  owner: string,
  accountId?: string,
) {
  const accountFilter = and(
    eq(socialAccounts.userId, owner),
    accountId ? eq(socialAccounts.id, accountId) : undefined,
  );
  const accounts = await tx
    .select({ id: socialAccounts.id })
    .from(socialAccounts)
    .where(accountFilter);
  if (accountId && !accounts.length)
    throw new ApiFailure(
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );

  const recordsFilter = and(
    eq(publishRecords.userId, owner),
    accountId ? eq(publishRecords.socialAccountId, accountId) : undefined,
  );
  const activeJobs = and(
    inArray(jobs.status, [jobState.queued, jobState.running]),
    sql`(
      (${jobs.type} in (${jobType.publish_video}, ${jobType.poll_publish_status},${jobType.set_youtube_cover}) and
        ${jobs.payload}->>'publishRecordId' in (${tx.select({ id: publishRecords.id }).from(publishRecords).where(recordsFilter)}))
      or (${jobs.type} = ${jobType.refresh_hourly_views} and ${jobs.payload}->>'socialAccountId' in (${tx.select({ id: socialAccounts.id }).from(socialAccounts).where(accountFilter)}))
      or (${jobs.type} = ${jobType.sync_account} and ${
        accounts.length
          ? inArray(
              jobs.dedupeKey,
              accounts.map(({ id }) => syncKey(id)),
            )
          : sql`false`
      })
    )`,
  );
  const pending = await tx
    .select()
    .from(jobs)
    .where(activeJobs)
    .orderBy(jobs.id)
    .for("update");
  const records = await tx
    .select({
      mediaFileId: publishRecords.mediaFileId,
      status: publishRecords.status,
      cover: sql<
        string | null
      >`${publishRecords.platformParams} #>> '{youtube,coverFileId}'`,
    })
    .from(publishRecords)
    .where(recordsFilter)
    .for("update");
  if (
    records.some(({ status }) => status === publishStatusSchema.enum.running) ||
    pending.some(
      ({ status, type }) =>
        status === jobState.running &&
        (type === jobType.publish_video || type === jobType.set_youtube_cover),
    )
  ) {
    throw new ApiFailure(
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      "A publication is running",
    );
  }
  const queued = pending.filter(({ status }) => status === jobState.queued);
  if (queued.length)
    await tx
      .update(jobs)
      .set({ status: jobState.cancelled, updatedAt: new Date() })
      .where(
        inArray(
          jobs.id,
          queued.map(({ id }) => id),
        ),
      );
  const revocations = await detachAccounts(tx, owner, accountId);
  const owned = and(
    eq(mediaFiles.userId, owner),
    ne(mediaFiles.status, mediaFileStatusSchema.enum.deleted),
  );
  const files = await tx
    .select()
    .from(mediaFiles)
    .where(
      accountId
        ? and(
            owned,
            records.length
              ? inArray(mediaFiles.id, [
                  ...new Set(
                    records.flatMap(({ mediaFileId, cover }) =>
                      cover ? [mediaFileId, cover] : [mediaFileId],
                    ),
                  ),
                ])
              : sql`false`,
            sql`not exists (${tx
              .select({ id: publishRecords.id })
              .from(publishRecords)
              .where(
                and(
                  eq(publishRecords.userId, owner),
                  sql`(${publishRecords.mediaFileId} = ${mediaFiles.id} or ${publishRecords.platformParams} #>> '{youtube,coverFileId}' = ${mediaFiles.id})`,
                ),
              )})`,
          )
        : owned,
    )
    .orderBy(mediaFiles.storageNodeId, mediaFiles.id)
    .for("update");
  for (const file of files) await queueMediaCleanup(tx, file);
  return revocations;
}
