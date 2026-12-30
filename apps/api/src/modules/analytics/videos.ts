import {
  type Db,
  mediaFiles,
  paginate,
  publishRecords,
  videoPerformanceSnapshots as snapshots,
} from "@tikhub/db";
import {
  type InsightMetric,
  type InsightScope,
  insightWindow,
  mediaFileStatusSchema,
  platformSchema,
  publicationTimes,
  publishStatusSchema,
  safePlatformUrl,
  utcDay,
  utcDays,
  type VideoSummary,
  videoMetricSchema,
  videoRankSchema,
  videosResultSchema,
} from "@tikhub/shared";
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { CacheService } from "./cache.service.js";
import {
  coverage,
  endPointDelta,
  metricStatus,
  snapshotMetric,
  unavailable,
} from "./metrics.js";
import {
  type InsightAccount,
  insightAccounts,
  insightNotFound,
} from "./scope.js";

type Window = { from?: string; to?: string };
type VideoMetric = (typeof videoMetricSchema.options)[number];
type Snapshot = typeof snapshots.$inferSelect;
type Work = {
  account: InsightAccount;
  id: string;
  rows: Snapshot[];
  link?: {
    mediaFileId: string | null;
    publishRecordId: string;
    platformUrl: string | null;
    publishedAt: Date | null;
    title: string | null;
  };
};
const columns = {
  views: "viewCount",
  likes: "likeCount",
  comments: "commentCount",
} as const;

export function videoMetricMap<T>(
  map: (key: VideoMetric) => T,
): Record<VideoMetric, T> {
  return {
    views: map("views"),
    likes: map("likes"),
    comments: map("comments"),
  };
}

type WorkKey = { account: string; video: string };
function selectedWorks(
  keys: WorkKey[] | undefined,
  account:
    | typeof snapshots.socialAccountId
    | typeof publishRecords.socialAccountId,
  video:
    | typeof snapshots.platformVideoId
    | typeof publishRecords.platformPostId,
) {
  if (!keys) return;
  if (!keys.length) return sql`false`;
  return sql`(${account},${video}) in (${sql.join(
    keys.map((key) => sql`(${key.account},${key.video})`),
    sql`,`,
  )})`;
}

function sampleRange(scope: SQL | undefined, query: Window, baseline: boolean) {
  const t = snapshots;
  const from = query.from;
  if (from && !baseline) return gte(t.metricDate, from);
  // Keep each metric's last known value, the last status and the latest usable link independently.
  const endpoints = [t.viewCount, t.likeCount, t.commentCount].map(
    (column) => sql`max(${t.metricDate}) filter(where ${column} is not null)`,
  );
  const dates = sql`(${t.socialAccountId},${t.platformVideoId},${t.metricDate}) in (
 select ${t.socialAccountId},${t.platformVideoId},unnest(array[max(${t.metricDate}),${sql.join(endpoints, sql`,`)},
 max(${t.metricDate}) filter(where ${t.mediaFileId} is not null and exists (
 select 1 from ${mediaFiles} where ${mediaFiles.userId}=${t.userId} and ${mediaFiles.id}=${t.mediaFileId} and ${mediaFiles.status}=${mediaFileStatusSchema.enum.ready}
 ))])
 from ${t} where ${and(scope, from ? lt(t.metricDate, from) : undefined)}
 group by ${t.socialAccountId},${t.platformVideoId})`;
  if (!from) return dates;
  return or(gte(t.metricDate, from), dates);
}

export async function readWorks(
  db: Db,
  owner: string | null,
  accounts: InsightAccount[],
  query: Window,
  id?: string,
  baseline = false,
  keys?: WorkKey[],
) {
  const ids = accounts.map(({ id }) => id);
  const t = publishRecords;
  const scope = and(
    owner === null ? undefined : eq(snapshots.userId, owner),
    inArray(snapshots.socialAccountId, ids),
    id ? eq(snapshots.platformVideoId, id) : undefined,
    selectedWorks(keys, snapshots.socialAccountId, snapshots.platformVideoId),
    !id && query.to ? lt(snapshots.metricDate, query.to) : undefined,
  );
  // Detail links refer to the current work even when its first sample falls after the selected interval.
  const range = sampleRange(scope, query, baseline);
  const samples =
    id && query.to
      ? or(
          and(lt(snapshots.metricDate, query.to), range),
          sampleRange(scope, {}, false),
        )
      : range;
  const [rows, records] = await Promise.all([
    db
      .select({ snapshot: snapshots, linkedMediaId: mediaFiles.id })
      .from(snapshots)
      .leftJoin(
        mediaFiles,
        and(
          eq(mediaFiles.userId, snapshots.userId),
          eq(mediaFiles.id, snapshots.mediaFileId),
          eq(mediaFiles.status, mediaFileStatusSchema.enum.ready),
        ),
      )
      .where(and(scope, samples))
      .orderBy(desc(snapshots.metricDate)),
    db
      .selectDistinctOn([t.socialAccountId, t.platformPostId], {
        account: t.socialAccountId,
        id: t.platformPostId,
        mediaFileId: mediaFiles.id,
        publishRecordId: t.id,
        platformUrl: t.platformPostUrl,
        publishedAt: t.publishedAt,
        title: t.title,
        name: mediaFiles.originalFilename,
      })
      .from(t)
      .leftJoin(
        mediaFiles,
        and(
          eq(mediaFiles.id, t.mediaFileId),
          eq(mediaFiles.userId, t.userId),
          eq(mediaFiles.status, mediaFileStatusSchema.enum.ready),
        ),
      )
      .where(
        and(
          owner === null ? undefined : eq(t.userId, owner),
          inArray(t.socialAccountId, ids),
          eq(t.status, publishStatusSchema.enum.published),
          eq(t.platformUnavailable, false),
          !id && query.to ? lt(t.publishedAt, new Date(query.to)) : undefined,
          id ? eq(t.platformPostId, id) : isNotNull(t.platformPostId),
          selectedWorks(keys, t.socialAccountId, t.platformPostId),
        ),
      )
      .orderBy(
        t.socialAccountId,
        t.platformPostId,
        desc(t.publishedAt),
        desc(t.id),
      ),
  ]);
  const index = new Map(accounts.map((account) => [account.id, account]));
  const works = new Map<string, Work>();
  function work(accountId: string, videoId: string) {
    const account = index.get(accountId);
    if (!account) throw insightNotFound();
    const key = JSON.stringify([accountId, videoId]);
    let found = works.get(key);
    if (!found) {
      found = { id: videoId, account, rows: [] };
      works.set(key, found);
    }
    return found;
  }
  for (const { snapshot: row, linkedMediaId } of rows)
    work(row.socialAccountId, row.platformVideoId).rows.push({
      ...row,
      mediaFileId: linkedMediaId,
    });
  for (const row of records) {
    if (!row.id) continue;
    const linked = work(row.account, row.id);
    linked.link ??= { ...row, title: row.title ?? row.name };
  }
  return [...works.values()];
}

function inWindow(row: Snapshot, { from, to }: Window) {
  return (!from || row.metricDate >= from) && (!to || row.metricDate < to);
}

export function summarizeWork(work: Work, window: Window): VideoSummary {
  const { account, id, rows, link } = work;
  const selected = rows.filter((row) => inWindow(row, window));
  const latest = selected[0];
  const failed = account.lastSyncFailedAt;
  const failedDay = failed && utcDay(failed);
  const newerFailure =
    failed &&
    failedDay &&
    (!window.from || failedDay >= window.from) &&
    (!window.to || failedDay < window.to) &&
    (!latest || failed > latest.collectedAt)
      ? failed
      : undefined;
  const metrics = videoMetricMap((metric) => {
    const available = selected.find((row) => row[columns[metric]] !== null);
    if (available)
      return snapshotMetric(available, metric, available[columns[metric]]);
    if (newerFailure)
      return unavailable(metricStatus.sync_failed, newerFailure);
    return snapshotMetric(latest, metric, latest?.[columns[metric]]);
  });
  const shares =
    latest?.shareCount != null &&
    latest.shareCount >= 0n &&
    latest.shareCount <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(latest.shareCount)
      : null;
  return {
    platform: account.platform,
    socialAccountId: account.id,
    platformVideoId: id,
    mediaFileId:
      link?.mediaFileId ??
      rows.find(({ mediaFileId }) => mediaFileId !== null)?.mediaFileId ??
      null,
    publishRecordId: link?.publishRecordId ?? null,
    platformUrl: safePlatformUrl(
      link?.platformUrl ?? latest?.platformDetails?.shareUrl,
      account.platform,
    ),
    platformDetails: latest?.platformDetails
      ? {
          ...latest.platformDetails,
          shareUrl: safePlatformUrl(
            latest.platformDetails.shareUrl,
            account.platform,
          ),
        }
      : null,
    title: link?.title ?? latest?.platformTitle ?? null,
    ...publicationTimes(
      selected
        .find((row) => row.platformPublishedAt != null)
        ?.platformPublishedAt?.toISOString() ?? null,
      link?.publishedAt?.toISOString() ?? null,
    ),
    shares,
    sharesStatus:
      shares != null
        ? metricStatus.available
        : newerFailure || latest?.dataStatus === metricStatus.sync_failed
          ? metricStatus.sync_failed
          : latest
            ? metricStatus.platform_unavailable
            : metricStatus.insufficient_snapshots,
    lastCollectedAt: latest?.collectedAt.toISOString() ?? null,
    metrics,
    dataStatus: newerFailure
      ? metricStatus.sync_failed
      : ((latest?.dataStatus as VideoSummary["dataStatus"]) ??
        metricStatus.insufficient_snapshots),
  };
}

export function workDeltas(work: Work, window: { from: string; to: string }) {
  const summary = summarizeWork(work, window);
  return videoMetricMap((metric) => {
    const result = endPointDelta(
      work.rows,
      window.from,
      window.to,
      (row) => snapshotMetric(row, metric, row[columns[metric]]),
      (row) => row[columns[metric]],
    );
    const known = summary.metrics[metric];
    if (
      result.metric.status !== metricStatus.available &&
      (known.status === metricStatus.sync_failed ||
        (result.metric.status === metricStatus.insufficient_snapshots &&
          known.status !== metricStatus.available))
    )
      return { ...result, metric: known };
    return result;
  });
}

export async function getVideos(
  cache: CacheService,
  db: Db,
  owner: string,
  query: InsightScope,
) {
  const accounts = await insightAccounts(db, owner, query);
  return cache.cached(
    owner,
    ["videos", accounts, query, utcDay()],
    60,
    videosResultSchema,
    () => videoPage(db, query.scope === "all" ? null : owner, accounts, query),
  );
}

function rankCandidates(
  owner: string | null,
  accounts: InsightAccount[],
  query: InsightScope,
  filter: SQL | undefined,
  pending: SQL,
) {
  // Rank by the latest non-null sample per work, matching summarizeWork even after a failed sync.
  const rank = videoRankSchema.enum;
  const s = snapshots;
  const tiktok = accounts
    .filter((a) => a.platform === platformSchema.enum.tiktok)
    .map((a) => a.id);
  if (query.rankBy === rank.shares || query.rankBy === rank.rate) {
    // Use one complete latest snapshot, never combine counts from different collections.
    // The rate score is the shared engagementRatePercent ratio without the ×100
    // scale (packages/shared/src/engagement.ts); null arithmetic and nullif keep
    // the same guards (missing counts or zero views are excluded).
    const score =
      query.rankBy === rank.shares
        ? sql`${s.shareCount}`
        : sql`(${s.likeCount}::numeric+${s.commentCount}+${s.shareCount})/nullif(${s.viewCount},0)`;
    return sql`select * from (select distinct on (${s.socialAccountId},${s.platformVideoId})
    ${s.socialAccountId} as account,${s.platformVideoId} as video,${score} as score from ${s}
    where ${and(filter, inArray(s.socialAccountId, tiktok))}
    order by ${s.socialAccountId},${s.platformVideoId},${s.metricDate} desc) latest where score is not null`;
  }
  if (query.rankBy === rank.growth) {
    const views = (
      where: SQL | undefined,
    ) => sql`select distinct on (${s.socialAccountId},${s.platformVideoId})
      ${s.socialAccountId} as account,${s.platformVideoId} as video,${s.viewCount} as views from ${s}
      where ${and(where, isNotNull(s.viewCount))}
      order by ${s.socialAccountId},${s.platformVideoId},${s.metricDate} desc`;
    const before = and(
      owner === null ? undefined : eq(s.userId, owner),
      inArray(
        s.socialAccountId,
        accounts.map((a) => a.id),
      ),
      lt(s.metricDate, query.from as string),
    );
    return sql`select account,video,closing.views-base.views as score from (${views(filter)}) closing join (${views(before)}) base using(account,video)`;
  }
  const rankColumn = query.rankBy && s[columns[query.rankBy]];
  return rankColumn
    ? sql`
      select distinct on (${s.socialAccountId},${s.platformVideoId})
        ${s.socialAccountId} as account,${s.platformVideoId} as video,${rankColumn} as score
      from ${s} where ${and(filter, isNotNull(rankColumn))}
      order by ${s.socialAccountId},${s.platformVideoId},${s.metricDate} desc`
    : sql`
      select account,video,max(collected) as score from (
        (select distinct on (${s.socialAccountId},${s.platformVideoId})
          ${s.socialAccountId} as account,${s.platformVideoId} as video,${s.collectedAt} as collected
        from ${s} where ${filter} order by ${s.socialAccountId},${s.platformVideoId},${s.metricDate} desc)
        ${pending}
      ) candidates group by account,video`;
}

async function videoPage(
  db: Db,
  owner: string | null,
  accounts: InsightAccount[],
  query: InsightScope,
  checkSize?: (n: number) => void,
) {
  const ids = accounts.map((a) => a.id);
  if (!ids.length) return paginate<VideoSummary>([], 0, query);
  const s = snapshots;
  const t = publishRecords;
  const filter = and(
    owner === null ? undefined : eq(s.userId, owner),
    inArray(s.socialAccountId, ids),
    query.from ? gte(s.metricDate, query.from) : undefined,
    query.to ? lt(s.metricDate, query.to) : undefined,
  );
  // Unfiltered lists also include published works awaiting their first snapshot.
  const pending = query.from
    ? sql``
    : sql`union all select ${t.socialAccountId},${t.platformPostId},null::timestamptz
    from ${t} where ${and(owner === null ? undefined : eq(t.userId, owner), inArray(t.socialAccountId, ids), eq(t.status, publishStatusSchema.enum.published), eq(t.platformUnavailable, false), isNotNull(t.platformPostId))}`;
  const offset = (query.page - 1) * query.pageSize;
  const candidates = rankCandidates(owner, accounts, query, filter, pending);
  const { rows } = await db.execute<{
    account: string;
    video: string;
    total: number;
    score: string;
  }>(sql`
    with works as (${candidates})
    select page.account,page.video,page.score,totals.total from (select count(*)::int as total from works) totals
    left join (select * from works order by score desc nulls last,account desc,video desc limit ${query.pageSize} offset ${offset}) page on true
    order by page.score desc nulls last,page.account desc,page.video desc`);
  const keys = rows.filter((row) => row.account != null);
  const total = rows[0].total;
  if (!keys.length) return paginate<VideoSummary>([], total, query);
  checkSize?.(total);
  const items: VideoSummary[] = [];
  // Bound the size of tuple filters for CSV exports.
  for (let start = 0; start < keys.length; start += 200) {
    const batch = keys.slice(start, start + 200);
    const works = await readWorks(
      db,
      owner,
      accounts,
      query,
      undefined,
      false,
      batch,
    );
    const summaries = new Map(
      works.map((work) => [
        JSON.stringify([work.account.id, work.id]),
        summarizeWork(work, query),
      ]),
    );
    for (const key of batch) {
      const summary = summaries.get(JSON.stringify([key.account, key.video]));
      if (summary)
        items.push(
          query.rankBy === videoRankSchema.enum.growth
            ? { ...summary, viewChange: Number(key.score) }
            : summary,
        );
    }
  }
  return paginate(items, total, query);
}

export async function listVideoSummaries(
  db: Db,
  owner: string,
  accounts: InsightAccount[],
  query: Omit<InsightScope, "page" | "pageSize">,
  checkSize: (size: number) => void,
  maxRows: number,
) {
  const page = await videoPage(
    db,
    query.scope === "all" ? null : owner,
    accounts,
    { ...query, page: 1, pageSize: maxRows },
    checkSize,
  );
  return page.items;
}

export async function getVideo(
  db: Db,
  owner: string,
  socialAccountId: string,
  platformVideoId: string,
  query: Window & { scope?: "all" },
) {
  const window = insightWindow(query);
  const accounts = await insightAccounts(db, owner, {
    socialAccountId,
    scope: query.scope,
  });
  const [work] = await readWorks(
    db,
    query.scope === "all" ? null : owner,
    accounts,
    window,
    platformVideoId,
    true,
  );
  if (!work) throw insightNotFound();
  const video = summarizeWork(work, window);
  const byDay = new Map(work.rows.map((row) => [row.metricDate, row]));
  const deltas = workDeltas(work, window);
  return {
    ...window,
    video,
    deltas: videoMetricMap<InsightMetric>((metric) => deltas[metric].metric),
    coverage: coverage(
      [
        ...Object.values(deltas).flatMap(({ dates }) => dates),
        ...work.rows
          .filter(
            (row) =>
              row.dataStatus === metricStatus.available &&
              inWindow(row, window),
          )
          .map(({ metricDate }) => metricDate),
      ],
      [video.lastCollectedAt],
    ),
    series: videoMetricSchema.options.map((metric) => ({
      platform: video.platform,
      socialAccountId,
      metric,
      points: utcDays(window.from, window.to).map((date) => {
        const row = byDay.get(date);
        return { date, ...snapshotMetric(row, metric, row?.[columns[metric]]) };
      }),
    })),
  };
}
