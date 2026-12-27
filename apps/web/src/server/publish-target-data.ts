import {
  enqueue,
  jobType,
  mediaFiles,
  publishBatches,
  publishKey,
  publishRecords,
  socialAccounts,
  storageNodes,
} from "@tikhub/db";
import {
  type CreatorInfo,
  canUpload,
  ERROR_CODES,
  mediaFileStatusSchema,
  type PublishTarget,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ApiFailure } from "./http";
import { lockCover } from "./publish-cover";
import {
  assertEligible,
  assessTarget,
  type draftInput,
  missingTarget,
  quotaBlock,
  targetConflict,
} from "./publish-target-validation";
import { publishUsage, type Reader, type Transaction, userTier } from "./quota";

type RecordRow = typeof publishRecords.$inferSelect;
const state = publishStatusSchema.enum;

export const ownedTarget = (owner: string, id: string) =>
  and(eq(publishRecords.userId, owner), eq(publishRecords.id, id));

export function toTarget(record: RecordRow): PublishTarget {
  const {
    caption,
    hashtags,
    title,
    description,
    tags,
    quotaDate,
    updatedAt,
    scheduledAt,
    ...rest
  } = record;
  return {
    id: rest.id,
    batchId: rest.batchId,
    version: rest.version,
    mediaFileId: rest.mediaFileId,
    socialAccountId: rest.socialAccountId,
    platform: rest.platform,
    status: rest.status,
    copy:
      rest.platform === platformSchema.enum.tiktok
        ? { caption, hashtags }
        : { title, description, tags },
    platformParams: rest.platformParams,
    scheduledAt: scheduledAt?.toISOString() ?? null,
    scheduleTimeZone: rest.scheduleTimeZone,
    quotaUtcDate: quotaDate,
    retryOfId: rest.retryOfId,
    updatedAt: updatedAt.toISOString(),
  };
}

export function targetValues({
  copy,
  platformParams,
  scheduledAt,
  scheduleTimeZone,
}: ReturnType<typeof draftInput>) {
  return {
    caption: copy && "caption" in copy ? (copy.caption ?? null) : null,
    hashtags: copy && "hashtags" in copy ? (copy.hashtags ?? null) : null,
    title: copy && "title" in copy ? (copy.title ?? null) : null,
    description:
      copy && "description" in copy ? (copy.description ?? null) : null,
    tags: copy && "tags" in copy ? (copy.tags ?? null) : null,
    platformParams,
    scheduledAt,
    scheduleTimeZone,
  };
}

export function readTarget(
  db: Reader,
  owner: string,
  id: string,
  lock = false,
) {
  const query = db.select().from(publishRecords).where(ownedTarget(owner, id));
  return lock ? query.for("update") : query;
}

export function expectTarget(
  row: RecordRow | undefined,
  expectedVersion: number,
  status: RecordRow["status"],
  batchId?: string,
) {
  if (!row || (batchId !== undefined && row.batchId !== batchId))
    throw missingTarget();
  if (row.status !== status || row.version !== expectedVersion)
    throw targetConflict(row);
  return row;
}

const sourceMedia = {
  width: mediaFiles.width,
  height: mediaFiles.height,
  videoCodec: mediaFiles.videoCodec,
  sizeBytes: mediaFiles.sizeBytes,
  durationSeconds: mediaFiles.durationSeconds,
  status: mediaFiles.status,
  deleteAfterAt: mediaFiles.deleteAfterAt,
  storageNodeId: mediaFiles.storageNodeId,
};
const sourceAccount = {
  grantedScopes: socialAccounts.grantedScopes,
  paused: socialAccounts.paused,
  status: socialAccounts.status,
  platform: socialAccounts.platform,
  hasRefreshToken: sql<boolean>`${socialAccounts.refreshTokenEncrypted} is not null`,
  expiresAt: socialAccounts.tokenExpiresAt,
};

export async function readSource(
  db: Reader,
  owner: string,
  mediaFileId: string,
  socialAccountId: string,
  lock = false,
) {
  const mediaQuery = db
    .select(sourceMedia)
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, mediaFileId),
      ),
    );
  const accountQuery = db
    .select(sourceAccount)
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.userId, owner),
        eq(socialAccounts.id, socialAccountId),
      ),
    );
  const [media] = await (lock ? mediaQuery.for("update") : mediaQuery);
  const [account] = await (lock ? accountQuery.for("update") : accountQuery);
  if (!media || !account) throw missingTarget();
  const [node] = media.storageNodeId
    ? await db
        .select({ status: storageNodes.status })
        .from(storageNodes)
        .where(eq(storageNodes.id, media.storageNodeId))
    : [];
  return sourceState(media, account, node);
}

function sourceState(
  media: Pick<
    typeof mediaFiles.$inferSelect,
    | "status"
    | "deleteAfterAt"
    | "durationSeconds"
    | "width"
    | "height"
    | "videoCodec"
    | "sizeBytes"
  >,
  account: Pick<
    typeof socialAccounts.$inferSelect,
    "paused" | "status" | "platform" | "grantedScopes"
  > & {
    hasRefreshToken: boolean;
    expiresAt: Date | null;
  },
  node: Pick<typeof storageNodes.$inferSelect, "status"> | null | undefined,
) {
  return {
    platform: account.platform,
    deleteAfterAt: media.deleteAfterAt,
    durationSeconds: media.durationSeconds,
    specifications: { ...media, sizeBytes: Number(media.sizeBytes) },
    authorizationEndsAt: account.hasRefreshToken ? null : account.expiresAt,
    mediaStatus: media.status,
    mediaReady:
      media.status === mediaFileStatusSchema.enum.ready &&
      Boolean(node) &&
      node?.status !== storageNodeStatusSchema.enum.disabled,
    accountReady:
      canUpload(account.platform, account.grantedScopes) &&
      !account.paused &&
      account.status === socialAccountStatusSchema.enum.active &&
      (account.hasRefreshToken ||
        !account.expiresAt ||
        account.expiresAt.getTime() > Date.now() + 60_000),
  };
}

export async function confirmEnqueue(
  tx: Transaction,
  owner: string,
  tierId: string | null,
  target: PublishTarget,
  source: Awaited<ReturnType<typeof readSource>>,
  creator?: CreatorInfo,
) {
  if (target.platform !== source.platform)
    throw new ApiFailure(
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Target account platform changed",
    );
  const { runAt, item } = assessTarget(
    target,
    { ...source, creator },
    new Date(),
  );
  assertEligible(item.blockers);
  await lockCover(
    tx,
    owner,
    target.mediaFileId,
    target.platformParams.youtube?.coverFileId,
  );
  const day = item.quotaUtcDate;
  if (tierId !== null) {
    const tier = await userTier(tx, tierId);
    const used = await publishUsage(tx, owner, day);
    if (used >= tier.maxDailyPublishes)
      assertEligible([
        quotaBlock(day, { used, limit: tier.maxDailyPublishes }),
      ]);
  }
  return {
    scheduledAt: runAt,
    quotaDate: day,
    status: state.queued,
    updatedAt: new Date(),
  };
}

export async function enqueueTarget(
  tx: Transaction,
  record: RecordRow,
  scheduledAt: Date,
) {
  const [job] = await enqueue(tx, {
    type: jobType.publish_video,
    dedupeKey: publishKey(record.id),
    payload: { publishRecordId: record.id, userId: record.userId },
    runAt: scheduledAt,
    maxAttempts: 1,
  });
  // A stale active job must not be reused to publish under an unexpected schedule.
  if (!job) throw targetConflict(record);
}

export async function touchBatch(
  tx: Transaction,
  owner: string,
  id: string,
  now: Date,
) {
  await tx
    .update(publishBatches)
    .set({ updatedAt: now })
    .where(and(eq(publishBatches.id, id), eq(publishBatches.userId, owner)));
}
