import {
  type Db,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  publishRecords,
  recordMetricEvents,
  scheduleMediaRetention,
  type Transaction,
  youtubeRevocations,
} from "@tikhub/db";
import {
  coverStatusSchema,
  mediaFileStatusSchema,
  publishStatusSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { syncAccount } from "./accounts.js";
import { refreshHourlyViews } from "./hourly-views.js";
import { inspectMedia } from "./inspect-media.js";
import {
  failPendingNotification,
  markNotificationUnknown,
  suppressLegacyNotification,
} from "./notification-state.js";
import { pollPublication, publishVideo } from "./publishing.js";
import { type Job, payloadId, settle } from "./queue.js";
import { syncR2 } from "./r2.js";
import { cleanupObject } from "./storage.js";
import { setYoutubeCover } from "./youtube-cover.js";
import { revokeYoutube } from "./youtube-revocation.js";

const publication = publishStatusSchema.enum;

type Registration = {
  pool: "publish" | "sync" | "cleanup" | "media" | "independent";
  handler: (
    db: Db,
    job: Job,
    master: string,
    signal: AbortSignal,
    publicUrl?: string,
  ) => Promise<unknown>;
  beforeRetry?: (tx: Transaction, job: Job) => Promise<string | null>;
  onExhausted?: (tx: Transaction, job: Job, reason: string) => Promise<unknown>;
};

// Only publish shares a budget. Independent pools each have their own two slots.
export const jobRegistry: Record<Job["type"], Registration> = {
  [jobType.publish_video]: {
    pool: "publish",
    handler: publishVideo,
    beforeRetry: async (tx, job) =>
      // Once submission may have reached the platform, never retry automatically.
      (await stopAmbiguousPublication(tx, job))
        ? WORKER_FAILURE_CODES.PUBLICATION_RESULT_UNKNOWN
        : null,
    onExhausted: failPublication,
  },
  [jobType.poll_publish_status]: {
    pool: "publish",
    handler: pollPublication,
    onExhausted: finishPolling,
  },
  [jobType.set_youtube_cover]: {
    pool: "publish",
    handler: setYoutubeCover,
    onExhausted: failCover,
  },
  [jobType.sync_account]: { pool: "sync", handler: syncAccount },
  [jobType.refresh_hourly_views]: {
    pool: "sync",
    handler: refreshHourlyViews,
  },
  [jobType.cleanup_object]: {
    pool: "cleanup",
    handler: cleanupObject,
    beforeRetry: recordCleanupFailure,
    onExhausted: failCleanup,
  },
  [jobType.revoke_youtube]: {
    pool: "independent",
    handler: revokeYoutube,
    onExhausted: discardRevocation,
  },
  [jobType.r2_usage_sync]: { pool: "independent", handler: syncR2 },
  [jobType.send_notification]: {
    pool: "independent",
    handler: suppressLegacyNotification,
    beforeRetry: markNotificationUnknown,
    onExhausted: failPendingNotification,
  },
  [jobType.inspect_media]: { pool: "media", handler: inspectMedia },
};

async function stopAmbiguousPublication(tx: Transaction, job: Job) {
  const [record] = await tx
    .update(publishRecords)
    .set({
      status: publication.manual_review,
      errorCode: WORKER_FAILURE_CODES.PUBLICATION_RESULT_UNKNOWN,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(publishRecords.id, payloadId(job, "publishRecordId")),
        isNull(publishRecords.submissionCompletedAt),
        inArray(publishRecords.status, [
          publication.running,
          publication.platform_accepted,
        ]),
      ),
    )
    .returning();
  if (record) {
    await scheduleMediaRetention(tx, record.mediaFileId);
  }
  return Boolean(record);
}

async function discardRevocation(tx: Transaction, job: Job) {
  await tx
    .delete(youtubeRevocations)
    .where(eq(youtubeRevocations.jobId, job.id));
}

async function failCleanup(tx: Transaction, job: Job) {
  const state = mediaFileStatusSchema.enum;
  await tx
    .update(mediaFiles)
    .set({ status: state.delete_failed, updatedAt: sql`now()` })
    .where(
      and(
        eq(mediaFiles.id, payloadId(job, "mediaFileId")),
        eq(mediaFiles.status, state.deleting),
      ),
    );
}

async function failCover(tx: Transaction, job: Job) {
  await tx
    .update(publishRecords)
    .set({ coverStatus: coverStatusSchema.enum.failed })
    .where(
      and(
        eq(publishRecords.id, payloadId(job, "publishRecordId")),
        eq(publishRecords.userId, payloadId(job, "userId")),
        eq(publishRecords.coverStatus, coverStatusSchema.enum.pending),
        eq(publishRecords.platformPostId, payloadId(job, "postId")),
      ),
    );
}

async function finishPolling(tx: Transaction, job: Job) {
  await stopAmbiguousPublication(tx, job);
}

async function failPublication(tx: Transaction, job: Job) {
  const [record] = await tx
    .update(publishRecords)
    .set({
      status: publication.failed,
      errorCode: WORKER_FAILURE_CODES.PUBLISH_ATTEMPTS_EXHAUSTED,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(publishRecords.id, payloadId(job, "publishRecordId")),
        eq(publishRecords.status, publication.queued),
      ),
    )
    .returning();
  if (record) {
    await scheduleMediaRetention(tx, record.mediaFileId);
  }
}

async function recordCleanupFailure(tx: Transaction, job: Job) {
  const fileId = payloadId(job, "mediaFileId");
  if (fileId)
    await recordMetricEvents(tx, [
      {
        metric: "cleanup_result",
        eventKey: `${job.id}:${job.attempts}`,
        dimensionKey: fileId,
        value: 1n,
      },
    ]);
  return null;
}

export async function failJob(tx: Transaction, job: Job, reason: string) {
  const policy = jobRegistry[job.type];
  const polling = job.type === jobType.poll_publish_status;
  const failures = polling ? Number(job.payload.pollFailures ?? 0) + 1 : 0;
  const stopCode = await policy.beforeRetry?.(tx, job);
  if (stopCode) {
    await settle(tx, job, jobState.failed, stopCode);
  } else if (job.attempts >= job.maxAttempts || failures >= 5) {
    await policy.onExhausted?.(tx, job, reason);
    await settle(tx, job, jobState.failed, reason);
  } else {
    await settle(
      tx,
      job,
      jobState.queued,
      reason,
      polling ? 20 : Math.min(300, 10 * 2 ** job.attempts),
      polling ? { ...job.payload, pollFailures: failures } : undefined,
    );
  }
}

export function recoverLeases(db: Db) {
  return db.transaction(async (tx) => {
    const expired = await tx
      .select()
      .from(jobs)
      .where(
        and(eq(jobs.status, jobState.running), sql`${jobs.lockedUntil}<now()`),
      )
      .orderBy(jobs.lockedUntil)
      .limit(50)
      .for("update", { skipLocked: true });
    for (const job of expired)
      await failJob(tx, job, WORKER_FAILURE_CODES.LEASE_EXPIRED);
    return expired.length;
  });
}
