import {
  type ApiError,
  type ApiResponse,
  type ApiSuccess,
  billablePublishStatuses,
  ERROR_CODES,
  type ErrorCode,
  jobStatusSchema,
  jobTypeSchema,
  mediaFileStatusSchema,
  publishStatusSchema,
  type QuotaUsage,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { getMockAuth, type MockActor } from "./auth";
import {
  dailyMetrics,
  jobs,
  mediaFiles,
  publishRecords,
  quotaTiers,
  socialAccounts,
  workspace,
} from "./data";

const mediaStatuses = mediaFileStatusSchema.enum;
const statuses = publishStatusSchema.enum;

export function adminResult<T>(
  actor: MockActor,
  run: () => ApiResponse<T>,
): ApiResponse<T> {
  return actor.role === userRoleSchema.enum.admin
    ? run()
    : failure(ERROR_CODES.FORBIDDEN, "Administrator access required");
}

export function ok<T>(data: T): ApiSuccess<T> {
  return { ok: true, data: structuredClone(data) };
}

export function failure(
  code: ErrorCode,
  message: string,
  details?: ApiError["error"]["details"],
): ApiError {
  return {
    ok: false,
    error: { code, message, ...(details ? { details } : {}) },
  };
}

export function notFound() {
  return failure(ERROR_CODES.NOT_FOUND, "Resource not found");
}

export function invalidState() {
  return failure(
    ERROR_CODES.INVALID_STATE_TRANSITION,
    "Action is unavailable in the current state",
  );
}

export function findProfile(userId: string) {
  const user = getMockAuth()
    .listUsers()
    .find(({ id }) => id === userId);
  if (!user) return null;
  if (user.role === userRoleSchema.enum.admin) return { user, tier: null };
  const tier = quotaTiers.find(({ id }) => id === user.tierId);
  return tier ? { user, tier } : null;
}

export function mockOwner(userId: string | null) {
  const user = userId ? findProfile(userId)?.user : undefined;
  if (user) return { id: user.id, name: user.name, email: user.email };
}
export function mockAdmin(id: string) {
  return findProfile(id)?.user.role === userRoleSchema.enum.admin;
}
export function accountsOwnedBy(userId: string) {
  return socialAccounts.filter((account) => account.userId === userId);
}

export function publishUsage(userId: string, day: string) {
  return publishRecords.filter(
    (record) =>
      record.userId === userId &&
      record.quotaDate === day &&
      billablePublishStatuses.some((status) => status === record.status),
  ).length;
}

export function usageFor(userId: string): QuotaUsage {
  const now = new Date().toISOString();
  const usage: QuotaUsage = {
    connectedAccounts: accountsOwnedBy(userId).length,
    dailyPublishes: publishUsage(userId, utcDay(new Date(now))),
    storageBytes: 0,
    largestFileBytes: 0,
  };
  for (const file of mediaFiles) {
    if (file.userId !== userId || file.status === mediaStatuses.deleted)
      continue;
    if (
      file.status === mediaStatuses.pending_upload &&
      file.expiresAt &&
      file.expiresAt <= now
    ) {
      file.status = mediaStatuses.deleted;
      file.thumbnailKey = null;
      file.thumbnailSizeBytes = null;
      workspace.mediaThumbnails.delete(file.id);
      continue;
    }
    usage.storageBytes += file.sizeBytes + (file.thumbnailSizeBytes ?? 0);
    usage.largestFileBytes = Math.max(usage.largestFileBytes, file.sizeBytes);
  }
  return usage;
}

export function publicationJob(id: string) {
  return jobs.find(
    ({ type, payload }) =>
      type === jobTypeSchema.enum.publish_video &&
      payload.publishRecordId === id,
  );
}

export function hasRunningPublication(ids: Set<string>) {
  return (
    publishRecords.some(
      ({ id, status }) => ids.has(id) && status === statuses.running,
    ) ||
    jobs.some(
      ({ status, payload }) =>
        status === jobStatusSchema.enum.running &&
        ids.has(payload.publishRecordId ?? ""),
    )
  );
}

export function removeMatching<T>(items: T[], test: (item: T) => boolean) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item !== undefined && test(item)) items.splice(index, 1);
  }
}

export function removeAccountPublications(
  accountIds: Set<string>,
  recordIds: Set<string>,
) {
  removeMatching(publishRecords, ({ id }) => recordIds.has(id));
  removeMatching(socialAccounts, ({ id }) => accountIds.has(id));
  removeMatching(dailyMetrics, ({ socialAccountId }) =>
    accountIds.has(socialAccountId),
  );
  // These jobs must no longer claim resources that were removed with the user's account.
  removeMatching(
    jobs,
    ({ payload }) =>
      recordIds.has(payload.publishRecordId ?? "") ||
      accountIds.has(payload.socialAccountId ?? ""),
  );
}
