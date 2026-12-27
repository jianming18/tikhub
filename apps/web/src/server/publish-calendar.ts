import {
  jobState,
  jobs,
  mediaFiles,
  publishKey,
  publishRecords,
  socialAccounts,
  users,
} from "@tikhub/db";
import {
  ERROR_CODES,
  type PublishCalendarItem,
  type PublishCalendarQuery,
  type PublishCalendarReschedule,
  publishStatusSchema,
} from "@tikhub/shared";
import { and, asc, count, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { webDb } from "./database";
import { ApiFailure } from "./http";
import {
  assertCalendarVersion,
  canReschedulePublication,
  checkScheduleQuota,
  lockOwnedPublication,
  parseCalendarReschedule,
  updateJobSchedule,
} from "./publish-scheduling";
import { ownedTarget, toTarget } from "./publish-target-data";
import { lockUser } from "./quota";
import {
  auditDelegation,
  isWorkspaceAdmin,
  resourceOwner,
} from "./resource-owner";
import { paginate } from "./serialization";

const { draft } = publishStatusSchema.enum;

export async function listPublishCalendar(
  owner: string,
  query: PublishCalendarQuery,
) {
  const db = webDb();
  const admin = await isWorkspaceAdmin(owner);
  if (query.socialAccountId) {
    const [owned] = await db
      .select({ id: socialAccounts.id })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.id, query.socialAccountId),
          admin ? undefined : eq(socialAccounts.userId, owner),
        ),
      );
    if (!owned)
      throw new ApiFailure(
        ERROR_CODES.NOT_FOUND,
        "Target account was not found",
      );
  }
  const filter = and(
    admin ? undefined : eq(publishRecords.userId, owner),
    sql`${publishRecords.status} <> ${draft}`.inlineParams(),
    gte(publishRecords.scheduledAt, new Date(query.from)),
    lt(publishRecords.scheduledAt, new Date(query.to)),
    query.platform ? eq(publishRecords.platform, query.platform) : undefined,
    query.socialAccountId
      ? eq(publishRecords.socialAccountId, query.socialAccountId)
      : undefined,
    query.status ? eq(publishRecords.status, query.status) : undefined,
  );
  const accountJoin = and(
    eq(socialAccounts.id, publishRecords.socialAccountId),
    eq(socialAccounts.userId, publishRecords.userId),
  );
  const mediaJoin = and(
    eq(mediaFiles.id, publishRecords.mediaFileId),
    eq(mediaFiles.userId, publishRecords.userId),
  );
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        record: publishRecords,
        owner: { id: users.id, name: users.name, email: users.email },
        account: {
          displayName: socialAccounts.displayName,
          username: socialAccounts.username,
        },
        media: { originalFilename: mediaFiles.originalFilename },
        job: {
          status: jobs.status,
          attempts: jobs.attempts,
          lockedAt: jobs.lockedAt,
          lockedUntil: jobs.lockedUntil,
          lockedBy: jobs.lockedBy,
        },
      })
      .from(publishRecords)
      .innerJoin(users, eq(users.id, publishRecords.userId))
      .innerJoin(socialAccounts, accountJoin)
      .innerJoin(mediaFiles, mediaJoin)
      .leftJoin(
        jobs,
        and(
          eq(jobs.dedupeKey, sql`${publishKey("")} || ${publishRecords.id}`),
          inArray(jobs.status, [jobState.queued, jobState.running]),
        ),
      )
      .where(filter)
      .orderBy(asc(publishRecords.scheduledAt), asc(publishRecords.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db
      .select({ total: count() })
      .from(publishRecords)
      .innerJoin(socialAccounts, accountJoin)
      .innerJoin(mediaFiles, mediaJoin)
      .where(filter),
  ]);
  const items = rows.flatMap(
    ({ record, account, media, job, owner }): PublishCalendarItem[] => {
      const {
        id,
        batchId,
        version,
        mediaFileId,
        socialAccountId,
        platform,
        status,
        copy,
        scheduledAt,
        quotaUtcDate,
        scheduleTimeZone,
      } = toTarget(record);
      if (!scheduledAt || status === draft) return [];
      return [
        {
          id,
          batchId,
          version,
          mediaFileId,
          socialAccountId,
          platform,
          status,
          copy,
          scheduledAt,
          quotaUtcDate,
          scheduleTimeZone,
          account,
          media,
          ...(admin && { owner }),
          canReschedule: canReschedulePublication(status, job ?? undefined),
        },
      ];
    },
  );
  return paginate(items, total, query);
}

export function reschedulePublication(
  actor: string,
  id: string,
  input: PublishCalendarReschedule,
) {
  return webDb().transaction(async (tx) => {
    const owner = await resourceOwner(actor, publishRecords, id, tx);
    const user = await lockUser(tx, owner);
    const { record, job } = await lockOwnedPublication(tx, owner, id);
    assertCalendarVersion(
      {
        status: record.status,
        scheduledAt: record.scheduledAt?.toISOString() ?? null,
        version: record.version,
      },
      job,
      input.expectedVersion,
    );
    const now = new Date();
    const scheduledAt = parseCalendarReschedule(input, now);
    const quotaDate = await checkScheduleQuota(
      tx,
      owner,
      user.tierId,
      record.quotaDate,
      scheduledAt,
    );
    await auditDelegation(
      tx,
      actor,
      owner,
      "reschedule_publication",
      "publication",
      id,
    );
    await updateJobSchedule(tx, job.id, scheduledAt, now);
    const [updated] = await tx
      .update(publishRecords)
      .set({
        scheduledAt,
        quotaDate,
        scheduleTimeZone: input.scheduleTimeZone,
        updatedAt: now,
      })
      .where(ownedTarget(owner, id))
      .returning();
    return { target: toTarget(updated) };
  });
}
