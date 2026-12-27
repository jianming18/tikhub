import {
  type AccountProfile,
  accountProfileSchema,
  ERROR_CODES,
  jobStatusSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { mockGrantedScopes, publishRecords } from "./data";
import { mockCollectionExists } from "./governance-collections";
import {
  accountsOwnedBy,
  failure,
  notFound,
  ok,
  publicationJob,
} from "./workspace";

export function mockProfileUpdate(
  owner: string,
  id: string,
  patch: Partial<AccountProfile>,
) {
  const account = accountsOwnedBy(owner).find((row) => row.id === id);
  if (!account) return notFound();
  const profile = accountProfileSchema.safeParse({
    ...account.profile,
    ...patch,
  });
  if (!profile.success)
    return failure(ERROR_CODES.VALIDATION_ERROR, "Invalid account profile");
  if (
    profile.data.groupId &&
    !mockCollectionExists("groups", owner, profile.data.groupId)
  )
    return notFound();
  account.profile = profile.data;
  return ok({ id, profile: profile.data });
}

export function mockAccountDetails(owner: string, id: string) {
  const row = accountsOwnedBy(owner).find((account) => account.id === id);
  if (!row) return notFound();
  const {
    platform,
    username,
    displayName,
    avatarUrl,
    status,
    profile,
    lastSyncedAt,
    nextSyncAt,
  } = row;
  const states = publishStatusSchema.enum;
  const records = publishRecords.filter(
    (record) => record.userId === owner && record.socialAccountId === id,
  );
  const summarize = (record: (typeof records)[number]) => ({
    id: record.id,
    mediaFileId: record.mediaFileId,
    status: record.status,
    scheduledAt: record.scheduledAt,
    updatedAt: record.updatedAt,
  });
  return ok({
    account: { id, platform, username, displayName, avatarUrl, status },
    profile,
    sync: { lastSyncedAt, nextSyncAt },
    authorization: {
      status,
      grantedScopes: mockGrantedScopes(row),
      expiresAt: null,
      canReauthorize: status !== socialAccountStatusSchema.enum.disconnected,
    },
    recentPublishes: records
      .filter((record) => record.status !== states.draft)
      .sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
      )
      .slice(0, 10)
      .map(summarize),
    upcomingPublishes: records
      .filter(
        (record) =>
          record.status === states.queued &&
          publicationJob(record.id)?.status === jobStatusSchema.enum.queued,
      )
      .sort(
        (a, b) =>
          a.scheduledAt.localeCompare(b.scheduledAt) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, 10)
      .map(summarize),
  });
}

export function mockAccountPause(owner: string, id: string, paused: boolean) {
  const account = accountsOwnedBy(owner).find((a) => a.id === id);
  if (!account) return notFound();
  if (!!account.paused === paused) return ok(null);
  const states = publishStatusSchema.enum;
  if (
    paused &&
    publishRecords.some(
      (r) =>
        r.userId === owner &&
        r.socialAccountId === id &&
        (r.status === states.running || r.status === states.queued),
    )
  )
    return failure(
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      "Publication queued or running",
    );
  account.paused = paused;
  account.nextSyncAt =
    paused || account.status !== socialAccountStatusSchema.enum.active
      ? null
      : new Date().toISOString();
  return ok(null);
}
