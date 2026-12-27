import {
  accountMetricSchema,
  analyticsAccountListSchema,
  ERROR_CODES,
  type InsightMetric,
  insightWindow,
  kpiStatusSchema,
  type Platform,
  platformSchema,
  publicationTimes,
  publishStatusSchema,
  shiftDay,
  socialAccountStatusSchema,
  type trendQuerySchema,
  userRoleSchema,
  utcDay,
  utcDays,
  type VideoSummary,
  videoMetricSchema,
  type videoQuerySchema,
  videoRankSchema,
  type weeklyQuerySchema,
} from "@tikhub/shared";
import { zonedDay } from "@tikhub/shared/server";
import type { z } from "zod";
import { mockAnalytics } from "./analytics";
import type { MockActor } from "./auth";
import { getMockAuth } from "./auth";
import { getGroupedAccounts } from "./client";
import { mediaFiles, publishRecords, socialAccounts, users } from "./data";
import { mockPage } from "./pagination";
import { accountsOwnedBy, failure, notFound, ok } from "./workspace";

const state = kpiStatusSchema.enum;
const publication = publishStatusSchema.enum;
type Scope = { scope?: "all"; platform?: Platform; socialAccountId?: string };

function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

const sampleTitles = [
  "城市夜景延迟摄影：从黄昏到凌晨的 60 秒变化",
  "TikTok 爆款开头 3 秒钩子拆解（附实拍对比与脚本模板）",
  "极简桌面改造 Vol.12：小空间收纳与灯光氛围布置全记录",
  "周末露营手冲咖啡入门",
  "剪辑提速技巧：用快捷键把粗剪时间压缩到一半以上",
  "2026 创作者设备清单：哪些值得买、哪些可以省下来",
  "一镜到底拍出电影感转场，手机也能轻松复刻",
  "新手做短视频最容易忽略的 5 个完播率细节复盘",
  "雨天窗边白噪音 + 键盘敲击声，适合专注工作 10 分钟",
  "从零搭建个人内容日历，一周提前排好 14 条选题",
  "超长标题压力测试：当视频标题在桌面端表格、对比弹窗和详情抽屉里同时出现时看看会不会撑破卡片布局或异常换行",
  "海边日落航拍花絮 #vlog #travel #cinematic",
];

export async function mockManagedAccounts(
  actor: MockActor,
  groupId?: string,
  search?: string,
) {
  if (actor.role !== userRoleSchema.enum.admin)
    return getGroupedAccounts(actor, groupId);
  const term = search?.trim().toLowerCase();
  const lists = await Promise.all(
    getMockAuth()
      .listUsers()
      .map(async ({ id, name, email }) => {
        const result = await getGroupedAccounts({ userId: id }, groupId);
        if (!result.ok) return [];
        return result.data
          .filter(
            (a) =>
              !term ||
              [
                a.platform,
                a.displayName,
                a.username,
                a.profile.alias,
                name,
                email,
              ].some((v) => v?.toLowerCase().includes(term)),
          )
          .map((a) => ({ ...a, owner: { id, name, email } }));
      }),
  );
  return ok(lists.flat());
}
export function mockAnalyticsAccounts(actor: MockActor) {
  const accounts = mockInsightAccounts(actor, { scope: "all" });
  if (!accounts.ok) return accounts;
  const owners = new Map(users.map((user) => [user.id, user]));
  return ok(
    analyticsAccountListSchema.parse(
      accounts.data.map((a) => ({
        ...a,
        profile: { alias: a.profile.alias },
        owner: owners.get(a.userId),
      })),
    ),
  );
}
export function mockInsightAccounts(actor: MockActor, query: Scope) {
  if (query.scope === "all" && actor.role !== userRoleSchema.enum.admin)
    return failure(ERROR_CODES.FORBIDDEN, "Administrator access required");
  const owned =
    query.scope === "all"
      ? socialAccounts.filter(
          (a) => a.status !== socialAccountStatusSchema.enum.disconnected,
        )
      : accountsOwnedBy(actor.userId);
  if (query.socialAccountId) {
    const account = owned.find(({ id }) => id === query.socialAccountId);
    if (!account) return notFound();
    if (query.platform && query.platform !== account.platform)
      return failure(
        ERROR_CODES.VALIDATION_ERROR,
        "Account and platform do not match",
      );
    return ok([account]);
  }
  return ok(
    owned.filter(
      (account) => !query.platform || account.platform === query.platform,
    ),
  );
}

function metric(
  status: InsightMetric["status"],
  value?: number,
  date = shiftDay(utcDay(), -1),
): InsightMetric {
  return status === state.available
    ? { status, value: value ?? 0, collectedAt: `${date}T12:00:00.000Z` }
    : {
        status,
        value: null,
        collectedAt:
          status === state.insufficient_snapshots
            ? null
            : `${date}T12:00:00.000Z`,
      };
}

function coverage(from: string | null, to: string | null) {
  return {
    availableFrom: from,
    availableTo: to,
    lastSyncedAt: to ? `${to}T12:00:00.000Z` : null,
  };
}

export function mockTrends(
  actor: MockActor,
  query: z.output<typeof trendQuerySchema>,
) {
  const accounts = mockInsightAccounts(actor, query);
  if (!accounts.ok) return accounts;
  const window = insightWindow(query, Number.parseInt(query.range ?? "7d", 10));
  const metrics = query.metrics ?? accountMetricSchema.options;
  const platforms = [...new Set(accounts.data.map(({ platform }) => platform))];
  const dates = utcDays(window.from, window.to);
  const today = zonedDay(new Date(), "America/Los_Angeles");
  const series = platforms.flatMap((platform) =>
    metrics.map((name) => {
      const rand = seeded(`series:${platform}:${name}:${window.from}`);
      const points = [];
      const baseScale = {
        followers: 420,
        views: 12800,
        likes: 960,
        video_count: 3,
      }[name];
      const tt = platform === platformSchema.enum.tiktok;
      let running = Math.round(
        baseScale * ((tt ? 64 : 48) + rand() * (tt ? 55 : 42)),
      );
      const daily = !tt && name === "likes";
      const synced = tt && name === "views";
      const count = accounts.data.filter((a) => a.platform === platform).length;
      for (const date of dates) {
        const swing =
          name === "video_count"
            ? Math.floor(rand() * 3)
            : Math.round((rand() - 0.36) * baseScale * 18);
        running = Math.max(0, running + swing);
        const missing = daily && (date < shiftDay(today, -30) || date >= today);
        points.push({
          date,
          ...(missing
            ? metric(state.insufficient_snapshots)
            : metric(
                state.available,
                daily ? Math.round(rand() * baseScale) : running,
                date,
              )),
        });
      }
      const valid = points.filter((p) => p.value !== null);
      const summary =
        daily || synced
          ? {
              source: daily
                ? ("youtube_daily" as const)
                : ("tiktok_videos" as const),
              ...coverage(valid[0]?.date ?? null, valid.at(-1)?.date ?? null),
              days: valid.length,
              total:
                daily && valid.length
                  ? valid.reduce((sum, p) => sum + (p.value ?? 0), 0)
                  : (valid.at(-1)?.value ?? null),
              videoCount: synced ? count * 9 : undefined,
            }
          : undefined;
      return {
        platform,
        socialAccountId: query.socialAccountId ?? null,
        metric: name,
        summary,
        points,
      };
    }),
  );
  const deltaFor = (
    platform: Platform,
    name: string,
    points: Array<{ status: InsightMetric["status"]; value: number | null }>,
  ) => {
    const first = points.find((p) => p.value != null)?.value;
    const last = [...points].reverse().find((p) => p.value != null)?.value;
    if (first == null || last == null)
      return metric(
        points.at(-1)?.status ?? state.insufficient_snapshots,
        undefined,
      );
    const rand = seeded(`delta:${platform}:${name}:${window.from}`);
    const diff = last - first;
    return metric(
      state.available,
      diff === 0 && name !== accountMetricSchema.enum.video_count
        ? Math.round((rand() - 0.45) * 240)
        : diff,
    );
  };
  return ok({
    ...window,
    accountEnds: query.accounts
      ? accounts.data.flatMap((a) =>
          metrics.map((key) => {
            const row = series.find(
              (item) => item.metric === key && item.platform === a.platform,
            );
            if (row?.summary) {
              const { summary } = row;
              const peers = accounts.data.filter(
                (peer) => peer.platform === a.platform,
              );
              const index = peers.indexOf(a);
              const share = (n: number) =>
                Math.floor(n / peers.length) + Number(index < n % peers.length);
              const total =
                summary.total === null ? null : share(summary.total);
              const start = row.points[0]?.value;
              return {
                socialAccountId: a.id,
                metric: key,
                summary: {
                  ...summary,
                  total,
                  videoCount:
                    summary.videoCount === undefined
                      ? undefined
                      : share(summary.videoCount),
                },
                value:
                  total === null
                    ? metric(state.insufficient_snapshots)
                    : metric(
                        state.available,
                        total,
                        summary.availableTo ?? undefined,
                      ),
                change:
                  summary.source === "youtube_daily" ||
                  start == null ||
                  total === null
                    ? metric(state.insufficient_snapshots)
                    : metric(
                        state.available,
                        total - share(start),
                        summary.availableTo ?? undefined,
                      ),
              };
            }
            const end = row?.points.at(-1);
            if (!end || end.value == null) {
              return {
                socialAccountId: a.id,
                metric: key,
                value: end ?? metric(state.insufficient_snapshots),
                change: metric(end?.status ?? state.insufficient_snapshots),
              };
            }
            const rand = seeded(`account:${a.id}:${key}:${window.to}`);
            const weight = 0.08 + rand() * 1.45;
            const value = Math.max(0, Math.round(end.value * weight));
            const changeRatio = (rand() - 0.35) * 0.28;
            const change =
              key === accountMetricSchema.enum.video_count
                ? Math.max(0, Math.floor(rand() * 9))
                : Math.round(value * changeRatio);
            return {
              socialAccountId: a.id,
              metric: key,
              value: { ...end, value },
              change: metric(state.available, change, shiftDay(window.to, -1)),
            };
          }),
        )
      : undefined,
    analytics:
      query.activity && platforms.length
        ? mockAnalytics(
            query.scope === "all" ? null : actor.userId,
            accounts.data.map((a) => a.id),
            window,
            query.timeZone,
            !!query.accounts,
          )
        : undefined,
    series,
    deltas: series.map(
      ({ platform, socialAccountId, metric: key, points, summary }) => ({
        platform,
        socialAccountId,
        metric: key,
        value:
          summary?.source === "youtube_daily"
            ? metric(state.insufficient_snapshots)
            : summary
              ? metric(
                  state.available,
                  (summary.total ?? 0) - (points[0]?.value ?? 0),
                  summary.availableTo ?? undefined,
                )
              : deltaFor(platform, key, points),
      }),
    ),
  });
}

function samples(actor: MockActor, query: Scope, date?: string) {
  const accounts = mockInsightAccounts(actor, query);
  if (!accounts.ok) return accounts;
  const statuses = [
    state.available,
    state.platform_unavailable,
    state.sync_failed,
    state.insufficient_snapshots,
  ] as const;
  const items: VideoSummary[] = accounts.data.flatMap((account) => {
    const record = publishRecords.find(
      (row) =>
        row.userId === account.userId &&
        row.socialAccountId === account.id &&
        row.status === publication.published,
    );
    const total = 12;
    return Array.from({ length: total }, (_, index): VideoSummary => {
      const status = index < 3 ? statuses[index + 1] : state.available;
      const isPrimary = index === 3;
      const rand = seeded(`video:${account.id}:${index}`);
      const views = Math.round(180 + rand() ** 2 * 1450000);
      const likes = Math.round(views * (0.015 + rand() * 0.095));
      const comments = Math.round(likes * (0.02 + rand() * 0.14));
      const shares = Math.round(likes * (0.04 + rand() * 0.22));
      const durationSeconds = 12 + Math.floor(rand() * 780);
      const daysAgo = 1 + Math.floor(rand() * 28);
      const hour = Math.floor(rand() * 24);
      const publishedAt =
        isPrimary && record?.publishedAt
          ? record.publishedAt
          : `${shiftDay(utcDay(), -daysAgo)}T${String(hour).padStart(2, "0")}:15:00.000Z`;
      const title =
        isPrimary && record?.title
          ? record.title
          : sampleTitles[
              Math.floor(rand() * sampleTitles.length) % sampleTitles.length
            ];
      const cover =
        account.platform === platformSchema.enum.youtube || index % 2 === 1
          ? "/preview/cover-1.webp"
          : "/preview/cover-0.webp";
      return {
        platform: account.platform,
        socialAccountId: account.id,
        platformVideoId: `${account.id}-${index + 1}`,
        mediaFileId: isPrimary ? (record?.mediaFileId ?? null) : null,
        publishRecordId: isPrimary ? (record?.id ?? null) : null,
        platformUrl: isPrimary ? (record?.platformPostUrl ?? null) : null,
        title: status === state.available ? title : null,
        dataStatus: status,
        ...(status === state.available
          ? {
              platformDetails: {
                description: title,
                coverUrl: null,
                shareUrl: null,
                durationSeconds,
                width: null,
                height: null,
                isAigc:
                  account.platform === platformSchema.enum.tiktok
                    ? rand() > 0.75
                    : null,
              },
              cover,
            }
          : {}),
        ...publicationTimes(
          null,
          status === state.available ? publishedAt : null,
        ),
        shares:
          status === state.available &&
          account.platform === platformSchema.enum.tiktok
            ? shares
            : null,
        sharesStatus:
          status === state.available &&
          account.platform === platformSchema.enum.youtube
            ? state.platform_unavailable
            : status,
        lastCollectedAt: metric(status, 0, date).collectedAt,
        metrics: {
          views: metric(status, views, date),
          likes: metric(status, likes, date),
          comments: metric(status, comments, date),
        },
      };
    });
  });
  return ok(items);
}

export function mockVideos(
  actor: MockActor,
  query: z.output<typeof videoQuerySchema>,
) {
  const result = samples(
    actor,
    query,
    query.to ? shiftDay(query.to, -1) : undefined,
  );
  if (!result.ok) return result;
  const { rankBy } = query;
  const items = rankBy
    ? result.data
        .flatMap((video) => {
          const { growth, shares, rate } = videoRankSchema.enum;
          if (rankBy === growth) {
            if (video.metrics.views.value === null) return [];
            const rand = seeded(
              `growth:${video.socialAccountId}:${video.platformVideoId}`,
            );
            const change = Math.round(
              video.metrics.views.value * (0.01 + rand() * 0.25),
            );
            return [{ score: change, video: { ...video, viewChange: change } }];
          }
          const score =
            rankBy === shares
              ? video.shares
              : rankBy === rate
                ? video.shares != null &&
                  video.metrics.views.value &&
                  video.metrics.comments.value != null &&
                  video.metrics.likes.value != null
                  ? (video.shares +
                      video.metrics.likes.value +
                      video.metrics.comments.value) /
                    video.metrics.views.value
                  : null
                : video.metrics[rankBy].value;
          return score === null ? [] : [{ score, video }];
        })
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.video.socialAccountId.localeCompare(a.video.socialAccountId) ||
            b.video.platformVideoId.localeCompare(a.video.platformVideoId),
        )
        .map((row) => row.video)
    : result.data;
  return ok(mockPage(items, query));
}

export function mockVideo(
  actor: MockActor,
  socialAccountId: string,
  id: string,
  query: { scope?: "all"; from?: string; to?: string },
) {
  const window = insightWindow(query);
  const last = shiftDay(window.to, -1);
  const result = samples(actor, { socialAccountId, scope: query.scope }, last);
  if (!result.ok) return result;
  const video = result.data.find(
    ({ platformVideoId }) => platformVideoId === id,
  );
  if (!video) return notFound();
  const rand = seeded(`video-delta:${socialAccountId}:${id}`);
  const deltas = {
    views: metric(
      video.dataStatus,
      video.metrics.views.value == null
        ? undefined
        : Math.round(video.metrics.views.value * (0.03 + rand() * 0.18)),
      last,
    ),
    likes: metric(
      video.dataStatus,
      video.metrics.likes.value == null
        ? undefined
        : Math.round(video.metrics.likes.value * (0.03 + rand() * 0.18)),
      last,
    ),
    comments: metric(
      video.dataStatus,
      video.metrics.comments.value == null
        ? undefined
        : Math.round(video.metrics.comments.value * (0.03 + rand() * 0.18)),
      last,
    ),
  };
  return ok({
    ...window,
    video,
    deltas,
    series: videoMetricSchema.options.map((key) => {
      const points = [];
      const total = video.metrics[key];
      const change = deltas[key];
      const days = (Date.parse(window.to) - Date.parse(window.from)) / 86400000;
      for (
        let date = window.from, index = 1;
        date < window.to;
        date = shiftDay(date, 1), index++
      ) {
        const point =
          total.value === null || change.value === null
            ? metric(total.status, undefined, date)
            : index === 3 && days > 3
              ? metric(state.sync_failed, undefined, date)
              : metric(
                  state.available,
                  total.value -
                    Math.round((change.value * (days - index)) / days),
                  date,
                );
        points.push({ date, ...point });
      }
      return { platform: video.platform, socialAccountId, metric: key, points };
    }),
    coverage:
      video.dataStatus === state.available
        ? coverage(shiftDay(window.from, -1), last)
        : coverage(null, null),
  });
}

export function mockWeekly(
  actor: MockActor,
  query: z.output<typeof weeklyQuerySchema>,
) {
  const accounts = mockInsightAccounts(actor, query);
  if (!accounts.ok) return accounts;
  const from = query.weekStart;
  const to = shiftDay(from, 7);
  const groups = accounts.data.map((account, index) => {
    const status = [
      state.available,
      state.sync_failed,
      state.platform_unavailable,
    ][index % 3];
    const ten = metric(status, 10, shiftDay(to, -1));
    const missing = {
      [state.sync_failed]: status === state.sync_failed ? 4 : 0,
      [state.platform_unavailable]:
        status === state.platform_unavailable ? 4 : 0,
      [state.insufficient_snapshots]: status === state.available ? 3 : 0,
    };
    const sample = {
      ...ten,
      eligibleCount: 4,
      observedCount: ten.value === null ? 0 : 1,
      missingCounts: missing,
    };
    const videos = samples(actor, {
      socialAccountId: account.id,
      scope: query.scope,
    });
    return {
      platform: account.platform,
      socialAccountId: account.id,
      publishedCount: 2,
      failedCount: 1,
      manualReviewCount: 0,
      videoDeltas: {
        views: sample,
        likes: sample,
        comments: {
          ...metric(state.insufficient_snapshots),
          eligibleCount: 4,
          observedCount: 0,
          missingCounts: {
            ...missing,
            [state.insufficient_snapshots]: 4,
            [state.sync_failed]: 0,
            [state.platform_unavailable]: 0,
          },
        },
      },
      accountDeltas: {
        followers: ten,
        video_count: ten,
        likes: ten,
        views: ten,
      },
      topVideos:
        videos.ok && status === state.available ? videos.data.slice(0, 1) : [],
      nextScheduled: [],
      coverage:
        status === state.available
          ? coverage(from, shiftDay(to, -1))
          : coverage(null, null),
    };
  });
  return ok({
    from,
    to,
    groups,
    unusedMedia:
      query.scope === "all"
        ? []
        : mediaFiles
            .filter(({ userId }) => userId === actor.userId)
            .slice(0, 1)
            .map(({ id, originalFilename }) => ({
              id,
              name: originalFilename,
            })),
  });
}
