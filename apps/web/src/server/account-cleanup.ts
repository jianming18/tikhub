import {
  attemptYoutubeRevocation,
  detachAccounts,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  platformRecorder,
  publishRecords,
  queueMediaCleanup,
  socialAccounts,
  syncKey,
} from "@tikhub/db";
import { observePlatformRequests, revokeYoutubeToken } from "@tikhub/platforms";
import {
  ERROR_CODES,
  mediaFileStatusSchema,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { webDb } from "./database";
import { getWebEnv } from "./env";
import { ApiFailure } from "./http";
import { webLogger } from "./log";
import { webPlatformGate } from "./platform-gate";
import type { Transaction } from "./quota";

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

export async function requestRevocations(ids: string[]) {
  const platform = platformSchema.enum.youtube;
  const attempts = await Promise.allSettled(
    ids.map(async (id) => {
      await attemptYoutubeRevocation(
        webDb(),
        id,
        getWebEnv().ENCRYPTION_MASTER_KEY,
        (token) =>
          observePlatformRequests(
            platformRecorder(webDb(), platform, null),
            () => revokeYoutubeToken(token),
            webPlatformGate(platform),
          ),
      );
    }),
  );
  const googleRevocationPending = attempts.some(
    (result) => result.status === "rejected",
  );
  if (googleRevocationPending)
    webLogger.warn("YouTube revocation pending worker retry");
  return { googleRevocationPending };
}
