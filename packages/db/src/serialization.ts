import {
  type AccountProfile,
  mediaFileSchema,
  platformParamsSchema,
  platformSchema,
  publicationSchema,
  socialAccountSchema,
} from "@tikhub/shared";
import { createLogger } from "@tikhub/shared/server";
import type {
  mediaFiles,
  publishRecords,
  socialAccountMetricsDaily,
  socialAccounts,
} from "./schema/index.js";

const logger = createLogger({ service: "db-serialization" });

type Metrics = Pick<
  typeof socialAccountMetricsDaily.$inferSelect,
  "followerCount" | "totalViews" | "totalLikes" | "videoCount"
>;
function serializeMetrics(row: Metrics) {
  const numeric = (value: bigint | null) =>
    value === null ? null : Number(value);
  return {
    followerCount: numeric(row.followerCount),
    totalViews: numeric(row.totalViews),
    totalLikes: numeric(row.totalLikes),
    videoCount: numeric(row.videoCount),
  };
}

export function serializeMedia(row: typeof mediaFiles.$inferSelect) {
  return mediaFileSchema.parse({
    ...row,
    sizeBytes: Number(row.sizeBytes),
    thumbnailKey: row.thumbnailPending ? null : row.thumbnailKey,
    thumbnailSizeBytes:
      row.thumbnailSizeBytes === null ? null : Number(row.thumbnailSizeBytes),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    deleteAfterAt: row.deleteAfterAt?.toISOString() ?? null,
  });
}

export function serializePublication(row: typeof publishRecords.$inferSelect) {
  const platformParams = platformParamsSchema.safeParse(row.platformParams);
  if (!platformParams.success) {
    logger.error(
      { err: platformParams.error, publicationId: row.id },
      "Stored publication platform parameters are invalid",
    );
    throw new Error("Stored publication platform parameters are invalid", {
      cause: platformParams.error,
    });
  }
  return publicationSchema.parse({
    id: row.id,
    userId: row.userId,
    socialAccountId: row.socialAccountId,
    mediaFileId: row.mediaFileId,
    platform: row.platform,
    title: row.title ?? row.caption?.slice(0, 100) ?? "",
    description: row.description ?? "",
    tags:
      row.platform === platformSchema.enum.tiktok
        ? (row.hashtags ?? [])
        : (row.tags ?? []),
    platformParams: platformParams.data,
    status: row.status,
    scheduledAt: (row.scheduledAt ?? row.createdAt).toISOString(),
    quotaDate: row.quotaDate,
    coverStatus: row.coverStatus,
    platformPostId: row.platformPostId,
    platformPostUrl: row.platformPostUrl,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    submissionCompletedAt: row.submissionCompletedAt?.toISOString() ?? null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

type Account = Omit<
  typeof socialAccounts.$inferSelect,
  "accessTokenEncrypted" | "refreshTokenEncrypted"
>;
export function accountProfile({
  groupId,
  alias,
  notes,
}: Account): AccountProfile {
  return { groupId, alias, notes };
}
export function serializeAccount(row: Account) {
  return socialAccountSchema.parse({
    ...row,
    profile: accountProfile(row),
    ...serializeMetrics(row),
    createdAt: row.createdAt.toISOString(),
    lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
    nextSyncAt: row.nextSyncAt?.toISOString() ?? null,
  });
}

export function paginate<T>(
  items: T[],
  total: number,
  { page, pageSize }: { page: number; pageSize: number },
) {
  return {
    items,
    pagination: {
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    },
  };
}
