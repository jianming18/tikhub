import {
  chargeR2,
  type Db,
  enqueue,
  jobState,
  jobType,
  mediaFiles,
  publishRecords,
  scheduleMediaRetention,
  socialAccounts,
  storageNodes,
  users,
} from "@tikhub/db";
import {
  checkCreator,
  checkPublication,
  PlatformRequestError,
  publicationFailure,
  reservePublishInit,
  submitMedia,
} from "@tikhub/platforms";
import {
  canUpload,
  coverStatusSchema,
  mediaFileStatusSchema,
  platformParamsSchema,
  platformSchema,
  publishReadPlan,
  publishStatusSchema,
  socialAccountStatusSchema,
  storageNodeStatusSchema,
  userStatusSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { and, eq } from "drizzle-orm";
import { ReauthorizationRequired, withAccountToken } from "./accounts.js";
import { type Job, payloadId, settle, withLease } from "./queue.js";
import { videoSource } from "./storage.js";

const state = publishStatusSchema.enum;

async function readContext(db: Db, job: Job) {
  const [row] = await db
    .select({
      record: publishRecords,
      account: socialAccounts,
      file: mediaFiles,
      node: storageNodes,
    })
    .from(publishRecords)
    .innerJoin(
      socialAccounts,
      eq(socialAccounts.id, publishRecords.socialAccountId),
    )
    .innerJoin(mediaFiles, eq(mediaFiles.id, publishRecords.mediaFileId))
    .leftJoin(storageNodes, eq(storageNodes.id, mediaFiles.storageNodeId))
    .where(eq(publishRecords.id, payloadId(job, "publishRecordId")));
  return row;
}

async function finish(
  db: Db,
  job: Job,
  from:
    | typeof state.queued
    | typeof state.running
    | typeof state.platform_accepted,
  values: Partial<typeof publishRecords.$inferInsert> & {
    status:
      | typeof state.published
      | typeof state.failed
      | typeof state.platform_accepted;
  },
) {
  await withLease(db, job, async (tx) => {
    const [row] = await tx
      .update(publishRecords)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(publishRecords.id, payloadId(job, "publishRecordId")),
          eq(publishRecords.status, from),
        ),
      )
      .returning();
    await settle(
      tx,
      job,
      values.status === state.failed ? jobState.failed : jobState.succeeded,
      values.errorCode,
    );
    if (row && from !== values.status) {
      await scheduleMediaRetention(tx, row.mediaFileId);
    }
  });
}

function cancel(db: Db, job: Job) {
  return withLease(db, job, async (tx) => {
    await settle(tx, job, jobState.cancelled);
  });
}

export async function publishVideo(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const row = await readContext(db, job);
  if (!row || row.record.status !== state.queued) return cancel(db, job);
  const { record, account, file, node } = row;
  const params = platformParamsSchema.safeParse(record.platformParams);
  if (
    !params.success ||
    !params.data[record.platform] ||
    account.paused ||
    account.status !== socialAccountStatusSchema.enum.active ||
    !node ||
    node.status === storageNodeStatusSchema.enum.disabled ||
    file.status !== mediaFileStatusSchema.enum.ready
  ) {
    return finish(db, job, state.queued, {
      status: state.failed,
      errorCode: WORKER_FAILURE_CODES.PUBLICATION_SOURCE_UNAVAILABLE,
    });
  }
  let enteredSubmission = false;
  try {
    await withAccountToken(
      db,
      job,
      account,
      master,
      async (token, snapshot, scopes) => {
        if (!canUpload(record.platform, scopes))
          throw new PlatformRequestError(403);
        await checkCreator(
          record.platform,
          token,
          params.data,
          record,
          file.durationSeconds,
        );
        await reservePublishInit(signal);
        // Reserve all expected ranges before starting a platform session. Extra reads pay separately.
        const { chunks: reads } = publishReadPlan(
          record.platform,
          Number(file.sizeBytes),
        );
        const active = await withLease(db, job, async (tx) => {
          // Serialize the submission boundary with deletion and disabling through the publication row.
          const [owner] = await tx
            .select({ status: users.status })
            .from(users)
            .where(eq(users.id, record.userId));
          const [authorized] = await tx
            .select({ id: socialAccounts.id })
            .from(socialAccounts)
            .where(
              and(
                eq(socialAccounts.id, account.id),
                eq(socialAccounts.paused, false),
                eq(
                  socialAccounts.status,
                  socialAccountStatusSchema.enum.active,
                ),
                snapshot,
              ),
            );
          if (owner?.status !== userStatusSchema.enum.active || !authorized)
            return false;
          if (!(await chargeR2(tx, node, 0, reads, "publish"))) {
            await settle(
              tx,
              job,
              jobState.queued,
              WORKER_FAILURE_CODES.PUBLICATION_SOURCE_UNAVAILABLE,
              300,
            );
            return "waiting";
          }
          const [started] = await tx
            .update(publishRecords)
            .set({ status: state.running, updatedAt: new Date() })
            .where(
              and(
                eq(publishRecords.id, record.id),
                eq(publishRecords.status, state.queued),
                eq(publishRecords.version, record.version),
              ),
            )
            .returning({ id: publishRecords.id });
          return Boolean(started);
        });
        if (active === "waiting") return;
        if (!active) return cancel(db, job);
        enteredSubmission = true;
        signal.throwIfAborted();
        const video = videoSource(db, node, file, master, signal, reads);
        let postId: string;
        try {
          postId = await submitMedia(record.platform, token, video, {
            ...record,
            platformParams: params.data,
          });
        } finally {
          video.close();
        }
        await withLease(db, job, async (tx) => {
          const yt = params.data.youtube;
          const cover =
            record.platform === platformSchema.enum.youtube &&
            (yt?.coverFileId || yt?.coverTimestampMs != null);
          const [accepted] = await tx
            .update(publishRecords)
            .set({
              coverStatus: cover ? coverStatusSchema.enum.pending : null,
              status: state.platform_accepted,
              platformPostId: postId,
              submissionCompletedAt:
                record.platform === platformSchema.enum.youtube
                  ? new Date()
                  : null,
              platformPostUrl:
                record.platform === platformSchema.enum.youtube
                  ? `https://www.youtube.com/watch?v=${encodeURIComponent(postId)}`
                  : null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(publishRecords.id, record.id),
                eq(publishRecords.status, state.running),
              ),
            )
            .returning({ id: publishRecords.id });
          if (!accepted) return settle(tx, job, jobState.cancelled);
          await scheduleMediaRetention(tx, record.mediaFileId);
          if (cover)
            await enqueue(tx, {
              type: jobType.set_youtube_cover,
              dedupeKey: `cover:${record.id}`,
              payload: {
                publishRecordId: record.id,
                userId: record.userId,
                postId,
              },
            });
          await enqueue(tx, {
            type: jobType.poll_publish_status,
            dedupeKey: `poll:${record.id}`,
            maxAttempts: 90,
            runAt: new Date(Date.now() + 20_000),
            payload: { publishRecordId: record.id, userId: record.userId },
          });
          await settle(tx, job, jobState.succeeded);
        });
      },
    );
  } catch (error) {
    if (
      error instanceof ReauthorizationRequired ||
      (error instanceof PlatformRequestError &&
        [400, 401, 403, 404, 413, 415, 422, 429].includes(error.status))
    ) {
      await finish(db, job, enteredSubmission ? state.running : state.queued, {
        status: state.failed,
        errorCode:
          error instanceof ReauthorizationRequired
            ? WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED
            : publicationFailure(error.code),
      });
      return;
    }
    throw error;
  }
}

export async function pollPublication(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const row = await readContext(db, job);
  if (
    !row ||
    row.record.status !== state.platform_accepted ||
    !row.record.platformPostId
  )
    return cancel(db, job);
  const { record, account } = row;
  await withAccountToken(db, job, account, master, async (token) => {
    signal.throwIfAborted();
    const params = platformParamsSchema.parse(record.platformParams);
    const visibility = params[record.platform]?.visibility;
    const result = await checkPublication(
      record.platform,
      token,
      record.platformPostId ?? "",
      visibility === "public",
      signal,
    );
    if (result.state === "failed")
      return finish(db, job, state.platform_accepted, {
        status: state.failed,
        errorCode:
          result.errorCode ??
          WORKER_FAILURE_CODES.PLATFORM_REJECTED_PUBLICATION,
      });
    const completedAt =
      record.submissionCompletedAt ??
      (result.state === "complete" ? new Date() : null);
    const postUrl = result.url ?? record.platformPostUrl;
    const complete = result.state === "complete";
    const confirmed = complete && result.publicConfirmed;
    const profile =
      account.platform === platformSchema.enum.tiktok &&
      account.username &&
      account.username !== account.displayName
        ? `https://www.tiktok.com/@${encodeURIComponent(account.username.replace(/^@/, ""))}`
        : null;
    const url =
      postUrl ??
      (profile && result.postId
        ? `${profile}/video/${encodeURIComponent(result.postId)}`
        : null);
    // Completion is durable even if moderation has not supplied a public ID yet.
    if (
      confirmed ||
      (complete && visibility !== "public") ||
      (completedAt && job.attempts >= job.maxAttempts)
    ) {
      return finish(db, job, state.platform_accepted, {
        status: confirmed ? state.published : state.platform_accepted,
        submissionCompletedAt: completedAt,
        publishedAt: confirmed ? new Date() : null,
        platformPostId: result.postId ?? record.platformPostId,
        platformPostUrl: url,
      });
    }
    if (job.attempts >= job.maxAttempts)
      throw new Error("Platform publication polling expired");
    await withLease(db, job, async (tx) => {
      if (completedAt && !record.submissionCompletedAt) {
        await tx
          .update(publishRecords)
          .set({ submissionCompletedAt: completedAt, updatedAt: new Date() })
          .where(
            and(
              eq(publishRecords.id, record.id),
              eq(publishRecords.status, state.platform_accepted),
            ),
          );
      }
      await settle(
        tx,
        job,
        jobState.queued,
        null,
        20,
        job.payload.pollFailures
          ? { ...job.payload, pollFailures: 0 }
          : undefined,
      );
    });
  });
}
