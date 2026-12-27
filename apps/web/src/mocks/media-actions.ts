import { randomUUID } from "node:crypto";
import {
  ERROR_CODES,
  jobStatusSchema,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  type mediaPresignSchema,
  type mediaPutRetrySchema,
  publishStatusSchema,
  r2Allocation,
  r2Limits,
  storageNodeStatusSchema,
  userRoleSchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { thumbnailObjectKey } from "@/server/media-thumbnail";
import { uploadCleanupBufferSeconds, uploadUrlSeconds } from "@/server/storage";
import type { MockActor } from "./auth";
import {
  jobs,
  mediaFiles,
  publishRecords,
  storageNodes,
  workspace,
} from "./data";
import { forgetMockThumbnail, uploadedMockThumbnail } from "./media-thumbnails";
import { mockPreviewUrl } from "./preview-clip";
import { mockNodeUsage } from "./r2-sync";
import {
  failure,
  findProfile,
  invalidState,
  notFound,
  ok,
  usageFor,
} from "./workspace";

const selectedAt = new Map<string, number>();
let selection = 0;

const statuses = mediaFileStatusSchema.enum;

export function reserveMedia(
  actor: MockActor,
  input: z.infer<typeof mediaPresignSchema>,
  origin?: string,
) {
  const { ownerId, thumbnail, ...video } = input;
  if (ownerId && actor.role !== userRoleSchema.enum.admin)
    return failure(ERROR_CODES.FORBIDDEN, "Administrator access required");
  const userId = ownerId ?? actor.userId;
  const totalSize = video.sizeBytes + (thumbnail?.sizeBytes ?? 0);
  const profile = findProfile(userId);
  if (!profile) return notFound();
  if (profile.tier && input.sizeBytes > profile.tier.maxFileSizeBytes) {
    return failure(
      ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
      "File size limit exceeded",
    );
  }
  if (
    profile.tier &&
    usageFor(userId).storageBytes + totalSize > profile.tier.maxStorageBytes
  ) {
    return failure(
      ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
      "Storage quota exceeded",
    );
  }
  const [candidate] = storageNodes
    .map((node) => {
      const objects = thumbnail ? 2 : 1;
      return {
        node,
        eligible: r2Allocation(
          mockNodeUsage(node),
          totalSize,
          objects,
          objects * 2,
        ).writeAvailable,
      };
    })
    .filter((c) => c.eligible)
    .sort(
      (a, b) =>
        (selectedAt.get(a.node.id) ?? 0) - (selectedAt.get(b.node.id) ?? 0) ||
        a.node.id.localeCompare(b.node.id),
    );
  const node = candidate?.node;
  if (!node)
    return failure(
      ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      "All storage nodes lack space or are unavailable",
    );
  selectedAt.set(node.id, ++selection);
  const id = randomUUID();
  const now = Date.now();
  const objectKey = `uploads/${userId}/${id}`;
  mediaFiles.push({
    ...video,
    id,
    userId,
    storageNodeId: node.id,
    objectKey,
    status: statuses.pending_upload,
    expiresAt: new Date(
      now + (uploadUrlSeconds + uploadCleanupBufferSeconds) * 1000,
    ).toISOString(),
    createdAt: new Date(now).toISOString(),
    deleteAfterAt: null,
    durationSeconds: video.durationSeconds ?? null,
    width: video.width ?? null,
    height: video.height ?? null,
    thumbnailKey: thumbnail ? thumbnailObjectKey(objectKey, thumbnail) : null,
    thumbnailSizeBytes: thumbnail?.sizeBytes ?? null,
    metadataStatus: mediaMetadataStatusSchema.enum.pending,
  });
  return ok({
    mediaFileId: id,
    thumbnailUpload:
      thumbnail && origin
        ? {
            url: new URL(`/api/media/${id}/thumbnail`, origin).href,
            headers: {
              "Content-Type": thumbnail.mimeType,
              "If-None-Match": "*",
            },
            expiresIn: uploadUrlSeconds,
          }
        : undefined,
  });
}

export function retryMockPut(
  { userId, role }: MockActor,
  id: string,
  { thumbnail }: z.infer<typeof mediaPutRetrySchema>,
  origin: string,
) {
  const file = mediaFiles.find(
    (f) =>
      f.id === id &&
      (role === userRoleSchema.enum.admin || f.userId === userId),
  );
  if (!file) return notFound();
  if (file.status !== statuses.pending_upload || !file.expiresAt)
    return invalidState();
  if (thumbnail && !file.thumbnailKey)
    return failure(ERROR_CODES.VALIDATION_ERROR, "Missing thumbnail");
  if (
    Date.parse(file.expiresAt) - Date.now() <=
    uploadCleanupBufferSeconds * 1000
  )
    return failure(ERROR_CODES.UPLOAD_REJECTED, "Upload link expired");
  const node = storageNodes.find((n) => n.id === file.storageNodeId);
  if (
    !node ||
    node.status === storageNodeStatusSchema.enum.disabled ||
    !node.fresh ||
    node.classA === null ||
    node.classA >= r2Limits.a - r2Limits.margin
  )
    return failure(
      ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      "Retry budget unavailable",
    );
  node.classA++;
  // Mock video transfers use simulateVideoUpload. No remote storage host is contacted.
  return ok({
    url: thumbnail
      ? new URL(`/api/media/${id}/thumbnail`, origin).href
      : `https://upload.invalid/${id}`,
  });
}

export function completeMedia({ userId, role }: MockActor, id: string) {
  usageFor(userId);
  const file = mediaFiles.find(
    (file) =>
      file.id === id &&
      (role === userRoleSchema.enum.admin || file.userId === userId),
  );
  if (!file) return notFound();
  if (file.status === statuses.ready) return ok(file);
  if (file.status !== statuses.pending_upload) return invalidState();
  if (file.thumbnailKey && !uploadedMockThumbnail(id))
    return failure(
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded thumbnail is missing",
    );
  const metadata = mediaMetadataStatusSchema.enum;
  file.metadataStatus =
    file.durationSeconds || file.width || file.thumbnailKey
      ? metadata.ready
      : metadata.unavailable;
  file.status = statuses.ready;
  file.expiresAt = null;
  return ok(file);
}

function ownedMedia({ userId, role }: MockActor, id: string) {
  usageFor(userId);
  return mediaFiles.find(
    (file) =>
      file.id === id &&
      (role === userRoleSchema.enum.admin || file.userId === userId) &&
      file.status !== statuses.deleted,
  );
}

export function getMediaFile(actor: MockActor, id: string) {
  const file = ownedMedia(actor, id);
  return file ? ok(file) : notFound();
}

export function deleteMedia(
  actor: MockActor,
  id: string,
  { pendingOnly = false } = {},
) {
  const file = ownedMedia(actor, id);
  if (!file) return notFound();
  if (pendingOnly && file.status !== statuses.pending_upload)
    return invalidState();
  return removeMediaFile(file);
}

function mockFileBlocked(file: (typeof mediaFiles)[number]) {
  const id = file.id;
  const publication = publishStatusSchema.enum;
  const jobsState = jobStatusSchema.enum;
  return publishRecords.some(
    (record) =>
      record.userId === file.userId &&
      record.mediaFileId === id &&
      (record.status === publication.draft ||
        record.status === publication.queued ||
        record.status === publication.running ||
        (record.status === publication.platform_accepted &&
          jobs.some(
            (job) =>
              job.dedupeKey === `poll:${record.id}` &&
              (job.status === jobsState.queued ||
                job.status === jobsState.running),
          ))),
  );
}
export function removeMediaFile(file: (typeof mediaFiles)[number]) {
  const id = file.id;
  if (mockFileBlocked(file))
    return failure(
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      "Cancel the publication or wait for it to finish before deleting this video",
    );
  workspace.mediaOrganization.delete(id);
  forgetMockThumbnail(id);
  file.thumbnailKey = null;
  file.thumbnailSizeBytes = null;
  file.status = statuses.deleted;
  file.expiresAt = null;
  return ok(null);
}

export function previewMedia({ userId, role }: MockActor, id: string) {
  const file = mediaFiles.find(
    (file) =>
      file.id === id &&
      (role === userRoleSchema.enum.admin || file.userId === userId),
  );
  if (!file) return notFound();
  if (file.status !== statuses.ready) return invalidState();
  return ok({ url: mockPreviewUrl, expiresIn: 300 });
}
