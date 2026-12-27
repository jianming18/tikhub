import {
  type AdminJob,
  ERROR_CODES,
  emptyAccountProfile,
  jobStatusSchema,
  jobTypeSchema,
  type MediaFile,
  type MediaFileStatus,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  type mediaOrganizationSchema,
  oauthPermissions,
  type Platform,
  type ProfileUser,
  type Publication,
  type PublishStatus,
  type PublishTarget,
  platformSchema,
  publishStatusSchema,
  type QuotaTier,
  RECOMMENDED_RUNTIME_SETTINGS,
  type SocialAccount,
  socialAccountStatusSchema,
  type UserRole,
  userRoleSchema,
  userStatusSchema,
  WORKER_FAILURE_CODES,
  type WorkerHeartbeat,
  workerHeartbeatStatusSchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { seedStorage } from "./r2-fixtures";

const roles = userRoleSchema.enum;
const userStatuses = userStatusSchema.enum;
const platforms = platformSchema.enum;
const accountStatuses = socialAccountStatusSchema.enum;
const mediaStatuses = mediaFileStatusSchema.enum;
const publicationStatuses = publishStatusSchema.enum;
const jobTypes = jobTypeSchema.enum;
const jobStatuses = jobStatusSchema.enum;

const now = new Date();
function dateAtOffset(days: number, hours?: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hours ?? date.getUTCHours(), 0, 0, 0);
  return date.toISOString();
}

export const workerHeartbeatTimeoutMs = 90_000;
const mockUserIds: Record<UserRole, string> = {
  [roles.admin]: "user-alex",
  [roles.user]: "user-jamie",
};

const seedQuotaTiers: QuotaTier[] = [
  {
    id: "tier-default",
    name: "Default",
    isDefault: true,
    maxAccounts: 5,
    maxDailyPublishes: 10,
    maxStorageBytes: 5368709120,
    maxFileSizeBytes: 1073741824,
  },
  ...["Creator", "Studio", "Team"].map((name, index) => ({
    id: `tier-${name.toLowerCase()}`,
    name,
    isDefault: false,
    maxAccounts: 10 * 2 ** index,
    maxDailyPublishes: 25 * 2 ** index,
    maxStorageBytes: 25 * 2 ** index * 1024 ** 3,
    maxFileSizeBytes: (2 + index) * 1024 ** 3,
  })),
];

export type MockUser = ProfileUser & {
  tierId: string | null;
  createdAt: string;
  lastActiveAt: string | null;
};
export const users: MockUser[] = [
  {
    id: mockUserIds.admin,
    name: "Alex Morgan",
    email: "alex@example.test",
    role: roles.admin,
    status: userStatuses.active,
    tierId: null,
    createdAt: dateAtOffset(-90),
    lastActiveAt: dateAtOffset(0),
  },
  {
    id: mockUserIds.user,
    name: "Jamie Chen",
    email: "jamie@example.test",
    role: roles.user,
    status: userStatuses.active,
    tierId: "tier-default",
    createdAt: dateAtOffset(-60),
    lastActiveAt: dateAtOffset(0),
  },
  {
    id: "user-riley",
    name: "Riley Park",
    email: "riley@example.test",
    role: roles.user,
    status: userStatuses.active,
    tierId: "tier-default",
    createdAt: dateAtOffset(-20),
    lastActiveAt: dateAtOffset(-7),
  },
  {
    id: "user-sam",
    name: "Sam Lee",
    email: "sam@example.test",
    role: roles.user,
    status: userStatuses.disabled,
    tierId: "tier-default",
    createdAt: dateAtOffset(-15),
    lastActiveAt: null,
  },
  ...(
    [
      ["Ari", 6, 1],
      ["Drew", 5, 2],
      ["Lee", 5, 1],
      ["Robin", 3, 1],
      ["Sky", 3, 3],
      ["Jules", 3, 2],
      ["Kai", 2, 0],
      ["Jo", 0, 1],
    ] as const
  ).map(([name, days, tier]) => ({
    id: `user-${name.toLowerCase()}`,
    name,
    email: `${name.toLowerCase()}@example.test`,
    role: roles.user,
    status: userStatuses.active,
    tierId: seedQuotaTiers[tier].id,
    createdAt: dateAtOffset(-days),
    lastActiveAt: dateAtOffset(-Math.floor(days / 2)),
  })),
];

export function mockGrantedScopes({
  platform,
  status,
}: Pick<SocialAccount, "platform" | "status">) {
  return status === accountStatuses.active
    ? Object.values(oauthPermissions[platform])
    : null;
}

const seedAccounts: SocialAccount[] = [
  {
    id: "account-tiktok-alex",
    userId: mockUserIds.admin,
    platformAccountId: "mock-tt-101",
    profile: { ...emptyAccountProfile },
    platform: platforms.tiktok,
    username: "alexstudio",
    displayName: "Alex Studio",
    avatarUrl: null,
    status: accountStatuses.active,
    followerCount: 12480,
    totalViews: null,
    totalLikes: 86400,
    videoCount: 57,
    createdAt: dateAtOffset(-64),
    lastSyncedAt: dateAtOffset(-1),
    nextSyncAt: dateAtOffset(0, 23),
    lastSyncError: null,
  },
  {
    id: "account-youtube-alex",
    userId: mockUserIds.admin,
    platformAccountId: "mock-yt-102",
    profile: { ...emptyAccountProfile },
    platform: platforms.youtube,
    username: "alexedits",
    displayName: "Alex Edits",
    avatarUrl: null,
    status: accountStatuses.active,
    followerCount: 3260,
    totalViews: 245100,
    totalLikes: null,
    videoCount: 41,
    createdAt: dateAtOffset(-50),
    lastSyncedAt: dateAtOffset(-1),
    nextSyncAt: dateAtOffset(0, 23),
    lastSyncError: null,
  },
  ...(
    [
      [
        platforms.tiktok,
        "tt-103",
        "momo_daily",
        "Momo 日常",
        98400,
        612000,
        128,
      ],
      [
        platforms.tiktok,
        "tt-104",
        "night_frames",
        "城市夜行镜头",
        45200,
        318000,
        84,
      ],
      [
        platforms.tiktok,
        "tt-105",
        "desk_craft",
        "极简桌面改造",
        28750,
        195400,
        63,
      ],
      [
        platforms.tiktok,
        "tt-106",
        "coffee_notes",
        "手冲咖啡实验室",
        19320,
        124800,
        52,
      ],
      [
        platforms.tiktok,
        "tt-107",
        "quick_cuts_cn",
        "快剪教学号",
        14800,
        96200,
        46,
      ],
      [
        platforms.tiktok,
        "tt-108",
        "pixel_travel",
        "像素旅行日记",
        7340,
        48900,
        31,
      ],
      [
        platforms.tiktok,
        "tt-109",
        "very_long_creator_handle",
        "超长账号名称压力测试：观察账号排行列表在窄列里会不会正常省略截断",
        3120,
        18400,
        19,
      ],
      [
        platforms.youtube,
        "yt-103",
        "alex_longform",
        "Alex 深度评测",
        64800,
        1940000,
        95,
      ],
      [
        platforms.youtube,
        "yt-104",
        "gear_lab_hq",
        "数码装备研究所",
        41500,
        1280000,
        74,
      ],
      [
        platforms.youtube,
        "yt-105",
        "edit_workflow",
        "剪辑工作流频道",
        27900,
        865000,
        58,
      ],
      [
        platforms.youtube,
        "yt-106",
        "soundscape_fm",
        "雨声与白噪音电台",
        18400,
        592000,
        44,
      ],
      [
        platforms.youtube,
        "yt-107",
        "drone_cinema",
        "航拍电影感合集",
        11200,
        374000,
        33,
      ],
      [
        platforms.youtube,
        "yt-108",
        "creator_diary",
        "独立创作者周记",
        6450,
        168000,
        27,
      ],
      [
        platforms.youtube,
        "yt-109",
        "yt_ultra_long_channel",
        "YouTube 超长频道名测试：验证进度条与右侧数字会不会被挤出去",
        2180,
        64200,
        14,
      ],
    ] as const
  ).map(
    (
      [platform, code, username, displayName, followers, metric, videoCount],
      index,
    ) => ({
      id: `account-${platform}-alex-${index + 3}`,
      userId: mockUserIds.admin,
      platformAccountId: `mock-${code}`,
      profile: { ...emptyAccountProfile },
      platform,
      username,
      displayName,
      avatarUrl: null,
      status: accountStatuses.active,
      followerCount: followers,
      totalViews: platform === platforms.youtube ? metric : null,
      totalLikes: platform === platforms.tiktok ? metric : null,
      videoCount,
      createdAt: dateAtOffset(-(48 - index * 2)),
      lastSyncedAt: dateAtOffset(-1),
      nextSyncAt: dateAtOffset(0, 23),
      lastSyncError: null,
    }),
  ),
  {
    id: "account-tiktok-jamie",
    userId: mockUserIds.user,
    platformAccountId: "mock-tt-201",
    profile: { ...emptyAccountProfile },
    platform: platforms.tiktok,
    username: "jamieframes",
    displayName: "Jamie Frames",
    platformProfile: {
      followingCount: 0,
      verified: false,
      biography: "Jamie Frames · Travel and photography",
    },
    avatarUrl: null,
    status: accountStatuses.active,
    followerCount: 4860,
    totalViews: null,
    totalLikes: 35700,
    videoCount: 29,
    createdAt: dateAtOffset(-45),
    lastSyncedAt: dateAtOffset(-1),
    nextSyncAt: dateAtOffset(0, 23),
    lastSyncError: null,
  },
  {
    id: "account-youtube-jamie",
    userId: mockUserIds.user,
    platformAccountId: "mock-yt-202",
    profile: { ...emptyAccountProfile },
    platform: platforms.youtube,
    username: "jamiecuts",
    displayName: "Jamie Cuts",
    avatarUrl: null,
    status: accountStatuses.reauth_required,
    followerCount: 870,
    totalViews: 62400,
    totalLikes: null,
    videoCount: 17,
    createdAt: dateAtOffset(-35),
    lastSyncedAt: dateAtOffset(-4),
    nextSyncAt: null,
    lastSyncError: WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED,
  },
  {
    id: "account-tiktok-riley",
    userId: "user-riley",
    platformAccountId: "mock-tt-301",
    profile: { ...emptyAccountProfile },
    platform: platforms.tiktok,
    username: "rileystudio",
    displayName: "Riley Studio",
    avatarUrl: null,
    status: accountStatuses.active,
    followerCount: 1480,
    totalViews: null,
    totalLikes: 9060,
    videoCount: 14,
    createdAt: dateAtOffset(-18),
    lastSyncedAt: dateAtOffset(-1),
    nextSyncAt: dateAtOffset(0, 23),
    lastSyncError: null,
  },
];

const seedMetrics = seedAccounts.flatMap((account) => {
  const latestDay = account.lastSyncedAt?.slice(0, 10);
  return Array.from({ length: 60 }, (_, index) => {
    const daysAgo = 60 - index;
    const metricDate = dateAtOffset(-daysAgo).slice(0, 10);
    if (
      !latestDay ||
      metricDate > latestDay ||
      metricDate < account.createdAt.slice(0, 10)
    )
      return [];
    const elapsed = Math.round(
      (Date.parse(latestDay) - Date.parse(metricDate)) / 86400000,
    );
    return [
      {
        id: `${account.id}:${metricDate}`,
        socialAccountId: account.id,
        metricDate,
        followerCount:
          account.followerCount === null
            ? null
            : Math.max(
                0,
                account.followerCount -
                  elapsed * 8 -
                  Math.round(Math.sin(elapsed * 2.15) * 10),
              ),
        totalViews:
          account.totalViews === null
            ? null
            : Math.max(
                0,
                account.totalViews -
                  elapsed * 200 -
                  Math.round(Math.sin(elapsed * 2.4) * 197),
              ),
        totalLikes:
          account.totalLikes === null
            ? null
            : account.totalLikes - elapsed * 75,
        videoCount:
          account.videoCount === null
            ? null
            : account.videoCount - Math.floor(elapsed / 5),
      },
    ];
  }).flat();
});

function video(
  id: string,
  userId: string | null,
  storageNodeId: string,
  originalFilename: string,
  sizeBytes: number,
  status: MediaFileStatus,
): MediaFile {
  return {
    id,
    userId,
    storageNodeId,
    objectKey: `uploads/${userId ?? "removed-user"}/${id}.mp4`,
    originalFilename,
    mimeType: "video/mp4",
    sizeBytes,
    durationSeconds: 48,
    width: 1080,
    height: 1920,
    thumbnailKey: null,
    thumbnailSizeBytes: null,
    metadataStatus: mediaMetadataStatusSchema.enum.ready,
    status,
    expiresAt: null,
    deleteAfterAt:
      status === mediaStatuses.delete_failed ? dateAtOffset(-1) : null,
    createdAt: dateAtOffset(-30),
  };
}
const clips = [
  ["coast_highway", 3, 45, false],
  ["phone_unboxing", 2, 72, true],
  ["camera_review", 0, 225, false],
  ["desk_tour", 1, 150, false],
  ["mobile_workflow", 2, 30, false],
  ["studio_lights", 1, 65, true],
  ["road_trip", 3, 87, false],
  ["camera_kit", 0, 48, true],
  ["field_notes", 0, 170, false],
  ["phone_setup", 2, 38, false],
] as const;
const samples = clips.map(([name, cover, duration, portrait], i) => ({
  ...video(
    `clip-${name}`,
    mockUserIds.admin,
    seedStorage[i % 3].id,
    `${name}.mp4`,
    Math.round(duration * 524288),
    mediaStatuses.ready,
  ),
  width: portrait ? 1080 : 1920,
  height: portrait ? 1920 : 1080,
  thumbnailKey: `preview/cover-${cover}.webp`,
  thumbnailSizeBytes: 256 * 1024,
  durationSeconds: duration,
  createdAt: dateAtOffset(-2 * i - 3),
  cover,
}));
export const previewCovers = new Map(
  samples.map(({ id, cover }) => [id, `/preview/cover-${cover}.webp`]),
);
previewCovers.set("media-alex-studio", "/preview/cover-1.webp");
previewCovers.set("media-jamie-bts", "/preview/cover-0.webp");
const seedMedia = [
  ...samples.map(({ cover: _, ...file }) => file),
  video(
    "media-alex-city",
    mockUserIds.admin,
    "storage-primary",
    "city-walk.mp4",
    128400000,
    mediaStatuses.ready,
  ),
  video(
    "media-alex-studio",
    mockUserIds.admin,
    "storage-primary",
    "studio-tour.mp4",
    94200000,
    mediaStatuses.ready,
  ),
  video(
    "media-jamie-light",
    mockUserIds.user,
    "storage-primary",
    "morning-light.mp4",
    88400000,
    mediaStatuses.ready,
  ),
  video(
    "media-jamie-bts",
    mockUserIds.user,
    "storage-primary",
    "behind-the-scenes.mp4",
    61200000,
    mediaStatuses.ready,
  ),
  video(
    "media-jamie-test",
    mockUserIds.user,
    "storage-archive",
    "camera-test.mp4",
    21000000,
    mediaStatuses.delete_failed,
  ),
  video(
    "media-removed",
    null,
    "storage-archive",
    "old-cut.mp4",
    38500000,
    mediaStatuses.delete_failed,
  ),
];

function publication(
  id: string,
  platform: Platform,
  userId: string,
  socialAccountId: string,
  mediaFileId: string,
  title: string,
  status: PublishStatus,
  scheduledAt: string,
): Publication {
  const published = status === publicationStatuses.published;
  const failed = status === publicationStatuses.failed;
  const review = status === publicationStatuses.manual_review;
  return {
    id,
    userId,
    socialAccountId,
    mediaFileId,
    platform,
    title,
    description: title,
    tags: [],
    platformParams:
      platform === platforms.tiktok
        ? {
            [platforms.tiktok]: {
              visibility: "private",
              disableComments: false,
              disableDuet: false,
              disableStitch: false,
            },
          }
        : {
            [platforms.youtube]: {
              visibility: "private",
              categoryId: "22",
              madeForKids: false,
            },
          },
    status,
    scheduledAt,
    quotaDate:
      status === publicationStatuses.draft ? null : scheduledAt.slice(0, 10),
    platformPostId: published ? `mock-${id}` : null,
    platformPostUrl: published ? `https://videos.example.test/${id}` : null,
    errorCode: failed ? ERROR_CODES.RATE_LIMITED : null,
    errorMessage: failed
      ? "Platform rate limit reached"
      : review
        ? "Platform acceptance could not be confirmed"
        : null,
    publishedAt: published ? scheduledAt : null,
    createdAt: scheduledAt < dateAtOffset(0) ? scheduledAt : dateAtOffset(-1),
    updatedAt: scheduledAt < dateAtOffset(0) ? scheduledAt : dateAtOffset(0),
  };
}
const seedPublications = [
  publication(
    "publish-city",
    platforms.tiktok,
    mockUserIds.admin,
    "account-tiktok-alex",
    "media-alex-city",
    "City Walk",
    publicationStatuses.queued,
    dateAtOffset(1, 16),
  ),
  publication(
    "publish-studio",
    platforms.youtube,
    mockUserIds.admin,
    "account-youtube-alex",
    "media-alex-studio",
    "Studio Tour",
    publicationStatuses.manual_review,
    dateAtOffset(-1, 12),
  ),
  publication(
    "publish-light",
    platforms.tiktok,
    mockUserIds.user,
    "account-tiktok-jamie",
    "media-jamie-light",
    "Morning Light",
    publicationStatuses.published,
    dateAtOffset(0),
  ),
  publication(
    "publish-bts",
    platforms.youtube,
    mockUserIds.user,
    "account-youtube-jamie",
    "media-jamie-bts",
    "Behind the Scenes",
    publicationStatuses.failed,
    dateAtOffset(-1, 9),
  ),
];

const historySeeds = [
  {
    userId: mockUserIds.admin,
    accountId: "account-youtube-alex",
    mediaFileId: "media-alex-studio",
    title: "Studio Notes",
  },
  {
    userId: mockUserIds.user,
    accountId: "account-youtube-jamie",
    mediaFileId: "media-jamie-bts",
    title: "Editing Notes",
  },
];
for (const seed of historySeeds) {
  for (let offset = 2; offset <= 28; offset += 2) {
    const sample =
      seed.userId === mockUserIds.admin && offset <= samples.length * 2
        ? samples[offset / 2 - 1]
        : undefined;
    seedPublications.push(
      publication(
        `publish-history-${seed.userId}-${offset}`,
        platforms.youtube,
        seed.userId,
        seed.accountId,
        sample?.id ?? seed.mediaFileId,
        sample?.originalFilename.replace(".mp4", "").replaceAll("_", " ") ??
          `${seed.title} ${String(15 - offset / 2).padStart(2, "0")}`,
        offset % 6 === 0
          ? publicationStatuses.failed
          : publicationStatuses.published,
        dateAtOffset(-offset, 14),
      ),
    );
  }
}

const workerId = "worker-mock-1";
const jobDefaults = {
  attempts: 0,
  maxAttempts: 3,
  dedupeKey: null,
  lockedAt: null,
  lockedUntil: null,
  lockedBy: null,
  lastError: null,
  createdAt: dateAtOffset(-1),
};
const seedJobs: AdminJob[] = [
  {
    ...jobDefaults,
    id: "job-city",
    type: jobTypes.publish_video,
    status: jobStatuses.queued,
    payload: { publishRecordId: "publish-city" },
    runAt: dateAtOffset(1, 16),
  },
  {
    ...jobDefaults,
    id: "job-light",
    type: jobTypes.publish_video,
    status: jobStatuses.succeeded,
    payload: { publishRecordId: "publish-light" },
    attempts: 1,
    runAt: dateAtOffset(0),
  },
  {
    ...jobDefaults,
    id: "job-sync",
    type: jobTypes.sync_account,
    status: jobStatuses.running,
    payload: { socialAccountId: "account-tiktok-alex" },
    dedupeKey: "sync:account:account-tiktok-alex",
    attempts: 1,
    runAt: dateAtOffset(0),
    lockedAt: now.toISOString(),
    lockedUntil: new Date(now.getTime() + 120000).toISOString(),
    lockedBy: workerId,
  },
  {
    ...jobDefaults,
    id: "job-cleanup",
    type: jobTypes.cleanup_object,
    status: jobStatuses.failed,
    payload: { mediaFileId: "media-jamie-test" },
    dedupeKey: "cleanup:file:media-jamie-test",
    attempts: 3,
    runAt: dateAtOffset(-1),
    lastError: "对象删除失败",
  },
];

// Deterministic submission history for admin preview so the 7-row mini area chart shows dense peaks.
// Keep total admin publishRecords under 100 (publish-export.test.ts fetches default page size 100)
// and use YouTube for media-alex-studio (media-library.test.ts asserts publishedPlatforms is ["youtube"]).
const activitySeeds: Array<[daysAgo: number, utcHour: number, count: number]> =
  [
    [1, 1, 2],
    [1, 4, 3],
    [1, 11, 4],
    [1, 14, 1],
    [2, 2, 1],
    [2, 6, 3],
    [2, 10, 5],
    [2, 13, 1],
    [3, 0, 1],
    [3, 5, 4],
    [3, 9, 2],
    [3, 12, 3],
    [3, 18, 1],
    [4, 3, 2],
    [4, 7, 1],
    [4, 11, 3],
    [4, 15, 2],
    [5, 1, 3],
    [5, 5, 2],
    [5, 12, 4],
    [5, 16, 1],
    [6, 4, 1],
    [6, 8, 3],
    [6, 13, 2],
    [7, 2, 2],
    [7, 6, 2],
    [7, 10, 3],
    [7, 14, 1],
  ];

let activityIndex = 0;
for (const [daysAgo, utcHour, count] of activitySeeds) {
  for (let i = 0; i < count; i += 1) {
    activityIndex += 1;
    const recordId = `publish-activity-sample-${activityIndex}`;
    const createdAt = dateAtOffset(-daysAgo, utcHour);
    seedPublications.push(
      publication(
        recordId,
        platforms.youtube,
        mockUserIds.admin,
        "account-youtube-alex",
        "media-alex-studio",
        `Sample Post ${String(activityIndex).padStart(2, "0")}`,
        publicationStatuses.published,
        createdAt,
      ),
    );
    seedJobs.push({
      ...jobDefaults,
      id: `job-activity-sample-${activityIndex}`,
      type: jobTypes.publish_video,
      status: jobStatuses.succeeded,
      payload: { publishRecordId: recordId },
      attempts: 1,
      createdAt,
      runAt: createdAt,
    });
  }
}

const seedHeartbeats: WorkerHeartbeat[] = [
  {
    workerId,
    status: workerHeartbeatStatusSchema.enum.running,
    startedAt: now.toISOString(),
    lastHeartbeatAt: now.toISOString(),
    metadata: {
      process: { averageCpuCores: 0.12, rssBytes: 94371840 },
      publishConcurrency: RECOMMENDED_RUNTIME_SETTINGS.publishConcurrency,
      syncConcurrency: RECOMMENDED_RUNTIME_SETTINGS.syncConcurrency,
      cleanupConcurrency: RECOMMENDED_RUNTIME_SETTINGS.cleanupConcurrency,
    },
  },
];

function initialWorkspace() {
  const tags = ["B-Roll", "Unboxing", "Tech", "Travel", "Vlog", "Studio"].map(
    (name, i) => ({
      name,
      id: `sample-tag-${i}`,
      userId: mockUserIds.admin,
      createdAt: dateAtOffset(-20),
      updatedAt: dateAtOffset(-20),
    }),
  );
  return {
    socialAccounts: seedAccounts,
    dailyMetrics: seedMetrics,
    mediaFiles: seedMedia,
    publishRecords: seedPublications,
    jobs: seedJobs,
    storageNodes: seedStorage,
    quotaTiers: seedQuotaTiers,
    heartbeats: seedHeartbeats,
    collections: {
      groups: new Map<
        string,
        {
          id: string;
          userId: string;
          name: string;
          createdAt: string;
          updatedAt: string;
        }
      >(),
      folders: new Map<
        string,
        {
          id: string;
          userId: string;
          name: string;
          createdAt: string;
          updatedAt: string;
        }
      >(),
      tags: new Map(tags.map((tag) => [tag.id, tag])),
    },
    mediaOrganization: new Map<string, z.infer<typeof mediaOrganizationSchema>>(
      samples.map(({ id, cover }, i) => [
        id,
        {
          folderId: null,
          tagIds: [tags[[1, 5, 2, 3][cover]].id, tags[i % 2 ? 4 : 0].id],
        },
      ]),
    ),
    mediaThumbnails: new Map<string, string>(),
    reportExportWindows: new Map<string, { started: number; count: number }>(),
    publishBatchOwners: new Map(
      seedPublications.map((record) => [record.id, record.userId]),
    ),
    publishTargetDetails: new WeakMap<
      Publication,
      Pick<
        PublishTarget,
        | "batchId"
        | "version"
        | "copy"
        | "platformParams"
        | "scheduledAt"
        | "scheduleTimeZone"
        | "retryOfId"
      >
    >(),
  };
}

const mockProcess = globalThis as typeof globalThis & {
  tikhubMockWorkspace?: ReturnType<typeof initialWorkspace>;
};

// Next.js compiles route handlers into separate bundles in the same process.
mockProcess.tikhubMockWorkspace ??= initialWorkspace();
export const workspace = mockProcess.tikhubMockWorkspace;
export const {
  socialAccounts,
  dailyMetrics,
  mediaFiles,
  publishRecords,
  jobs,
  storageNodes,
  quotaTiers,
  heartbeats,
} = workspace;
