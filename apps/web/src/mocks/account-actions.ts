import { randomUUID } from "node:crypto";
import {
  ERROR_CODES,
  emptyAccountProfile,
  jobStatusSchema,
  type Platform,
  platformSchema,
  socialAccountStatusSchema,
  tiktokVisibilitySchema,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { getMockAuth, type MockActor } from "./auth";
import {
  dailyMetrics,
  jobs,
  mediaFiles,
  publishRecords,
  socialAccounts,
} from "./data";
import {
  accountsOwnedBy,
  failure,
  findProfile,
  hasRunningPublication,
  invalidState,
  notFound,
  ok,
  removeAccountPublications,
  removeMatching,
} from "./workspace";

const statuses = socialAccountStatusSchema.enum;
const syncCooldownMs = 2 * 60 * 60 * 1000;

export function startOAuth(
  { userId }: MockActor,
  platform: Platform,
  accountId?: string,
) {
  const profile = findProfile(userId);
  if (!profile) return notFound();
  const accounts = accountsOwnedBy(userId);
  if (accountId) {
    const account = accounts.find(
      (entry) => entry.id === accountId && entry.platform === platform,
    );
    if (!account) return notFound();
    if (account.status === statuses.disconnected) return invalidState();
    account.status = statuses.active;
    account.lastSyncError = null;
    account.nextSyncAt = account.paused ? null : new Date().toISOString();
    return ok(account);
  }
  if (profile.tier && accounts.length >= profile.tier.maxAccounts) {
    return failure(
      ERROR_CODES.ACCOUNT_LIMIT_EXCEEDED,
      "Connected account limit reached",
    );
  }
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const suffix = id.slice(0, 6);
  const account = {
    id,
    userId,
    platform,
    platformAccountId: id,
    profile: { ...emptyAccountProfile },
    username: `${platform}_${suffix}`,
    displayName: `${profile.user.name} · ${suffix}`,
    status: statuses.active,
    createdAt,
    nextSyncAt: createdAt,
    lastSyncedAt: null,
    lastSyncError: null,
    avatarUrl: null,
    followerCount: null,
    totalViews: null,
    totalLikes: null,
    videoCount: null,
  };
  socialAccounts.push(account);
  return ok(account);
}

export function syncAccount({ userId }: MockActor, id: string) {
  const account = accountsOwnedBy(userId).find((entry) => entry.id === id);
  if (!account) return notFound();
  if (account.paused || account.status !== statuses.active)
    return invalidState();
  const now = Date.now();
  const pending = jobs.some(
    ({ status, payload, lockedUntil }) =>
      payload.socialAccountId === id &&
      (status === jobStatusSchema.enum.queued ||
        (status === jobStatusSchema.enum.running &&
          (!lockedUntil || Date.parse(lockedUntil) > now))),
  );
  if (
    pending ||
    (account.lastSyncedAt &&
      now - Date.parse(account.lastSyncedAt) < syncCooldownMs)
  ) {
    return failure(
      ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
      "Account sync cooldown is active",
    );
  }
  account.lastSyncedAt = new Date(now).toISOString();
  account.nextSyncAt = new Date(now + syncCooldownMs).toISOString();
  const metricDate = utcDay(new Date(account.lastSyncedAt));
  const { followerCount, totalViews, totalLikes, videoCount } = account;
  const snapshot = {
    id: `${id}:${metricDate}`,
    socialAccountId: id,
    metricDate,
    followerCount,
    totalViews,
    totalLikes,
    videoCount,
  };
  removeMatching(dailyMetrics, ({ id }) => id === snapshot.id);
  dailyMetrics.push(snapshot);
  return ok(account);
}

function removeResources(
  userId: string,
  accountIds: Set<string>,
  recordIds: Set<string>,
  fileIds: Set<string>,
) {
  removeAccountPublications(accountIds, recordIds);
  const retainedMedia = new Set(
    publishRecords.map(({ mediaFileId }) => mediaFileId),
  );
  const removedMedia = new Set(
    mediaFiles
      .filter(
        (file) =>
          file.userId === userId &&
          fileIds.has(file.id) &&
          !retainedMedia.has(file.id),
      )
      .map(({ id }) => id),
  );
  removeMatching(mediaFiles, ({ id }) => removedMedia.has(id));
  removeMatching(jobs, ({ payload }) =>
    removedMedia.has(payload.mediaFileId ?? ""),
  );
}

function activePublication() {
  return failure(
    ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
    "A publication is in progress",
  );
}

export function unlinkAccount({ userId }: MockActor, id: string) {
  if (!accountsOwnedBy(userId).some((entry) => entry.id === id))
    return notFound();
  const records = publishRecords.filter(
    (record) => record.userId === userId && record.socialAccountId === id,
  );
  const recordIds = new Set(records.map(({ id }) => id));
  if (hasRunningPublication(recordIds)) return activePublication();
  removeResources(
    userId,
    new Set([id]),
    recordIds,
    new Set(records.map(({ mediaFileId }) => mediaFileId)),
  );
  return ok({ googleRevocationPending: false });
}

export function deleteAccount({ userId }: MockActor, email: string) {
  const profile = findProfile(userId);
  if (!profile) return notFound();
  const auth = getMockAuth();
  if (profile.user.role === userRoleSchema.enum.admin)
    return auth.removeAccount(userId, email);
  const records = publishRecords.filter((record) => record.userId === userId);
  const recordIds = new Set(records.map(({ id }) => id));
  if (hasRunningPublication(recordIds)) return activePublication();
  const result = auth.removeAccount(userId, email);
  if (!result.ok) return result;
  removeResources(
    userId,
    new Set(accountsOwnedBy(userId).map(({ id }) => id)),
    recordIds,
    new Set(
      mediaFiles.filter((file) => file.userId === userId).map(({ id }) => id),
    ),
  );
  return result;
}

export function mockCreator({ userId, role }: MockActor, id: string) {
  const account = (
    role === userRoleSchema.enum.admin
      ? socialAccounts
      : accountsOwnedBy(userId)
  ).find((a) => a.id === id && a.platform === platformSchema.enum.tiktok);
  if (!account) return notFound();
  if (account.paused || account.status !== statuses.active)
    return invalidState();
  return ok({
    nickname: account.displayName,
    visibility: [...tiktokVisibilitySchema.options],
    commentDisabled: false,
    duetDisabled: false,
    stitchDisabled: false,
    maxDurationSeconds: 600,
  });
}
