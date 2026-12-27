import {
  type AdminUsersQuery,
  type ApiResponse,
  adminOverviewSchema,
  adminUserSortSchema,
  ERROR_CODES,
  insightWindow,
  type JobsQuery,
  jobStatusSchema,
  type MediaQuery,
  mediaFileStatusSchema,
  type Profile,
  type ProfileUser,
  type PublishQuery,
  platformMetricsSchema,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  userRoleSchema,
  userStatusSchema,
  utcDay,
  utcDays,
  workerHeartbeatStatusSchema,
  youtubeWebhookModeSchema,
} from "@tikhub/shared";
import { storageSummary } from "../lib/storage-summary";
import { mockDispatchThreshold, mockUserActivity } from "./admin-insights";
import { getMockAuth, type MockActor } from "./auth";
import {
  heartbeats,
  jobs,
  mediaFiles,
  mockGrantedScopes,
  publishRecords,
  quotaTiers,
  socialAccounts,
  storageNodes,
  workerHeartbeatTimeoutMs,
} from "./data";
import { mockCollectionExists } from "./governance-collections";
import {
  mockMediaExtra,
  mockMediaFilters,
  mockScheduledJobs,
} from "./media-governance";
import { buildMockOverview } from "./overview-metrics";
import { mockPage } from "./pagination";
import { mockGroupPage, mockPublicationTarget } from "./publish-targets";
import { advanceMockSyncs, mockNodeUsage } from "./r2-sync";
import {
  accountsOwnedBy,
  adminResult,
  findProfile,
  mockOwner,
  notFound,
  ok,
  usageFor,
} from "./workspace";

const mediaStatuses = mediaFileStatusSchema.enum;
const publishStatuses = publishStatusSchema.enum;
const jobStatuses = jobStatusSchema.enum;

export async function getProfile(
  actor: MockActor,
): Promise<ApiResponse<Profile>> {
  const profile = findProfile(actor.userId);
  if (!profile) return notFound();
  const { user, tier: quotaTier } = profile;
  const { id, name, email, role: userRole, status } = user;
  const profileUser: ProfileUser = {
    id,
    name,
    email,
    role: userRole,
    status,
  };
  return ok({
    user: profileUser,
    ...(userRole === userRoleSchema.enum.admin && {
      storageSummary: storageSummary(storageWithUsage()),
    }),
    quotaTier,
    usage: usageFor(user.id),
  });
}

export async function getAccounts(actor: Pick<MockActor, "userId">) {
  return ok(accountsOwnedBy(actor.userId));
}

export async function getGroupedAccounts(
  actor: Pick<MockActor, "userId">,
  groupId?: string,
) {
  if (groupId && !mockCollectionExists("groups", actor.userId, groupId))
    return notFound();
  const accounts = await getAccounts(actor);
  return ok(
    accounts.data
      .filter((account) => !groupId || account.profile.groupId === groupId)
      .map((account) => ({
        ...account,
        traffic: {
          requests: null,
          averageMs: null,
          limited: null,
          chunks: null,
          lastSuccessAt: null,
        },
        grantedScopes: mockGrantedScopes(account),
        tokenExpiresAt: null,
      })),
  );
}

export async function getOverview(actor: MockActor) {
  const profile = await getProfile(actor);
  return profile.ok ? ok(buildMockOverview(profile.data)) : profile;
}

export async function getMedia(actor: MockActor, query: MediaQuery) {
  usageFor(actor.userId);
  const admin = actor.role === userRoleSchema.enum.admin;
  if (!admin && query.ownerId)
    return {
      ok: false as const,
      error: {
        code: ERROR_CODES.FORBIDDEN,
        message: "Administrator access required",
      },
    };
  const matching = mockMediaFilters(
    admin ? (query.ownerId ?? null) : actor.userId,
    query,
  );
  if (!matching.ok) return matching;
  const result = mockPage(matching.data, query);
  return ok({
    ...result,
    items: result.items.map((file) => mockMediaListEntry(actor, file)),
  });
}

export function mockMediaListEntry(
  actor: MockActor,
  file: (typeof mediaFiles)[number],
) {
  return {
    ...mockMediaExtra(file),
    ...(actor.role === userRoleSchema.enum.admin && {
      owner: mockOwner(file.userId),
    }),
    scheduledJobs: mockScheduledJobs(file.userId ?? actor.userId, file.id),
  };
}

export function mockPublicationScope(
  actor: MockActor,
  query: Pick<PublishQuery, "mediaFileId" | "socialAccountId">,
) {
  if (
    query.mediaFileId &&
    !mediaFiles.some(
      (file) => file.id === query.mediaFileId && file.userId === actor.userId,
    )
  )
    return notFound();
  if (
    query.socialAccountId &&
    !accountsOwnedBy(actor.userId).some(
      (account) => account.id === query.socialAccountId,
    )
  )
    return notFound();
  return ok(null);
}

export async function getPublications(
  actor: MockActor,
  query: PublishQuery,
  range: "history" | "all" = query.groupBy ? "history" : "all",
) {
  const admin = actor.role === userRoleSchema.enum.admin;
  if (!admin) {
    const scope = mockPublicationScope(actor, query);
    if (!scope.ok) return scope;
  }
  const rows = publishRecords
    .filter(
      (record) =>
        (admin || record.userId === actor.userId) &&
        (range !== "history" || record.status !== publishStatuses.draft) &&
        (!query.status || record.status === query.status) &&
        (!query.platform || record.platform === query.platform) &&
        (!query.mediaFileId || record.mediaFileId === query.mediaFileId) &&
        (!query.socialAccountId ||
          record.socialAccountId === query.socialAccountId),
    )
    .sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    )
    .map((r) => ({
      ...mockPublicationTarget(r),
      ...(admin && { owner: mockOwner(r.userId) }),
    }));
  return ok(query.groupBy ? mockGroupPage(rows, query) : mockPage(rows, query));
}

export async function getPublication(actor: MockActor, id: string) {
  const record = publishRecords.find(
    (entry) =>
      entry.id === id &&
      (actor.role === userRoleSchema.enum.admin ||
        entry.userId === actor.userId),
  );
  return record
    ? ok({
        ...mockPublicationTarget(record),
        ...(actor.role === userRoleSchema.enum.admin && {
          owner: mockOwner(record.userId),
        }),
      })
    : notFound();
}

export async function getAdminUsers(actor: MockActor, query: AdminUsersQuery) {
  return adminResult(actor, () => {
    const email = query.email?.toLowerCase();
    const sort = adminUserSortSchema.enum;
    const matching = getMockAuth()
      .listUsers()
      .filter(
        (user) =>
          (!query.tierId || user.tierId === query.tierId) &&
          (!email || user.email.toLowerCase().includes(email)) &&
          (!query.status || user.status === query.status),
      );
    return ok(
      mockPage(
        matching
          .map((user) => ({
            ...user,
            quotaTier: quotaTiers.find(({ id }) => id === user.tierId) ?? null,
            usage: usageFor(user.id),
          }))
          .sort((a, b) => {
            const size = a.usage.storageBytes - b.usage.storageBytes;
            const time = Date.parse(a.createdAt) - Date.parse(b.createdAt);
            const order =
              query.sort === sort.mostStorage
                ? -size
                : query.sort === sort.leastStorage
                  ? size
                  : query.sort === sort.oldest
                    ? time
                    : -time;
            return order || a.id.localeCompare(b.id);
          }),
        query,
      ),
    );
  });
}

export async function getQuotaTiers(actor: MockActor) {
  return adminResult(actor, () => {
    const users = getMockAuth().listUsers();
    return ok(
      quotaTiers.map((tier) => ({
        ...tier,
        assignedUsers: users.filter(({ tierId }) => tierId === tier.id).length,
      })),
    );
  });
}

export function storageWithUsage() {
  advanceMockSyncs();
  return storageNodes.map(mockNodeUsage);
}

export async function getStorageNodes(actor: MockActor) {
  return adminResult(actor, () => ok(storageWithUsage()));
}

export async function getJobs(actor: MockActor, query: JobsQuery) {
  return adminResult(actor, () => {
    advanceMockSyncs();
    return ok(
      mockPage(
        jobs.filter((job) => {
          if (query.jobId && query.jobId !== job.id) return false;
          const record = publishRecords.find(
            (r) => r.id === job.payload.publishRecordId,
          );
          const account = socialAccounts.find(
            (r) => r.id === job.payload.socialAccountId,
          );
          const file = mediaFiles.find((r) => r.id === job.payload.mediaFileId);
          const owner =
            job.payload.userId ??
            record?.userId ??
            account?.userId ??
            file?.userId;
          const email = owner ? findProfile(owner)?.user.email : undefined;
          return (
            (!query.platform ||
              query.platform === (record?.platform ?? account?.platform)) &&
            (!query.userId || query.userId === owner) &&
            (!query.email ||
              email?.toLowerCase().includes(query.email.toLowerCase())) &&
            (!query.runDate || utcDay(new Date(job.runAt)) === query.runDate) &&
            (!query.type || job.type === query.type) &&
            (!query.status || job.status === query.status)
          );
        }),
        query,
      ),
    );
  });
}

export async function getHealth(actor: MockActor) {
  return adminResult(actor, () => {
    const latest =
      heartbeats
        .map(({ lastHeartbeatAt }) => lastHeartbeatAt)
        .sort()
        .at(-1) ?? null;
    const online = heartbeats.some(
      ({ lastHeartbeatAt, status }) =>
        status === workerHeartbeatStatusSchema.enum.running &&
        Date.now() - Date.parse(lastHeartbeatAt) <= workerHeartbeatTimeoutMs,
    );
    return ok({
      recentActiveUsers: getMockAuth()
        .listUsers()
        .filter(
          (u) =>
            u.role === userRoleSchema.enum.user &&
            u.status === userStatusSchema.enum.active &&
            u.lastActiveAt &&
            Date.parse(u.lastActiveAt) >= Date.now() - 900000 &&
            Date.parse(u.lastActiveAt) <= Date.now(),
        ).length,
      web: {
        online: true,
        process: { averageCpuCores: 0.03, rssBytes: 125829120 },
      },
      pendingDispatch: 2,
      dispatchDelaySeconds: 0,
      dispatchThresholdSeconds: mockDispatchThreshold(actor.userId),
      redis: {
        core: {
          online: true,
          latencyMs: 2,
          usedBytes: 12345678,
          maxBytes: 536870912,
          connections: 8,
          hits: 245,
          misses: 13,
          evictions: 0,
          aof: true,
        },
        cache: {
          online: true,
          latencyMs: 1,
          usedBytes: 9876543,
          maxBytes: 268435456,
          connections: 3,
          hits: 350,
          misses: 18,
          evictions: 0,
          aof: false,
        },
      },
      postgres: { online: true, latencyMs: 8, sizeBytes: 52428800 },
      caddy: {
        online: true,
        responses: {
          from: new Date(Date.now() - 60000).toISOString(),
          to: new Date().toISOString(),
          codes: { "200": 128, "404": 3, "502": 1 },
        },
      },
      worker: {
        online,
        lastHeartbeatAt: latest,
        heartbeats,
      },
      storage: storageWithUsage().map(({ id, name, usedBytes }) => ({
        id,
        name,
        usedBytes,
      })),
      rootDiskFreeBytes: 85899345920,
      counts: {
        queued: jobs.filter(({ status }) => status === jobStatuses.queued)
          .length,
        running: jobs.filter(({ status }) => status === jobStatuses.running)
          .length,
        failed: jobs.filter(({ status }) => status === jobStatuses.failed)
          .length,
        manualReview: publishRecords.filter(
          ({ status }) => status === publishStatuses.manual_review,
        ).length,
        deleteFailed: mediaFiles.filter(
          ({ status }) => status === mediaStatuses.delete_failed,
        ).length,
      },
    });
  });
}

export function getPlatformMetrics(actor: MockActor) {
  return adminResult(actor, () => {
    const { tiktok, youtube } = platformSchema.enum;
    const authorized = { [tiktok]: 0, [youtube]: 0 };
    for (const account of socialAccounts)
      if (account.status === socialAccountStatusSchema.enum.active)
        authorized[account.platform]++;
    return ok(
      platformMetricsSchema.parse({
        youtubeWebhook: {
          mode: youtubeWebhookModeSchema.enum.off,
          unsubscribed: authorized[youtube],
          pending: 0,
          waiting: 0,
          receiving: 0,
          expired: 0,
          lastReceivedAt: null,
        },
        authorized,
        traffic: {
          [tiktok]: {
            requests: 52,
          },
          [youtube]: {
            requests: 38,
          },
        },
      }),
    );
  });
}
export function getAdminOverview(actor: MockActor) {
  return adminResult(actor, () => {
    const { from, to } = insightWindow({}, 7, true);
    const users = getMockAuth().listUsers();
    const daily = utcDays(from, to).map((date) => ({
      date,
      ...mockUserActivity(users, date),
    }));
    return ok(
      adminOverviewSchema.parse({
        totalUsers: users.length,
        daily,
      }),
    );
  });
}
