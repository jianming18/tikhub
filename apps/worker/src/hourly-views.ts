import {
  backfillHourlyViewSnapshots,
  type Db,
  jobState,
  publishRecords,
  saveHourlyViewSnapshot,
  videoPerformanceSnapshots as snapshots,
  socialAccounts,
  socialAccountViewsHourly,
} from "@tikhub/db";
import { fetchVideoViews } from "@tikhub/platforms";
import {
  oauthPermissions,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  utcHourStart,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { and, asc, desc, eq, gt, isNotNull, lte, sql } from "drizzle-orm";
import { ReauthorizationRequired, withAccountToken } from "./accounts.js";
import { type Job, settle, withLease } from "./queue.js";

const dayMs = 86_400_000;
const hourMs = 3_600_000;
const viewWindowDays = 15;
const backfillHours = 24;

const publishedJoin = and(
  eq(publishRecords.id, snapshots.publishRecordId),
  eq(publishRecords.userId, snapshots.userId),
  eq(publishRecords.socialAccountId, snapshots.socialAccountId),
  eq(publishRecords.status, publishStatusSchema.enum.published),
  eq(publishRecords.platformUnavailable, false),
  eq(publishRecords.platformPostId, snapshots.platformVideoId),
);

const effectivePublishedAt = sql<Date | null>`coalesce(${snapshots.platformPublishedAt}, ${publishRecords.publishedAt})`;

function viewCount(value: bigint | string | null) {
  if (value === null) return null;
  return typeof value === "string" ? BigInt(value) : value;
}

async function recentPublishedIds(
  db: Db,
  account: typeof socialAccounts.$inferSelect,
  cutoff: Date,
) {
  const rows = await db
    .selectDistinctOn([publishRecords.id], {
      postId: publishRecords.platformPostId,
      publishedAt: publishRecords.publishedAt,
      snapshotPublishedAt: snapshots.platformPublishedAt,
    })
    .from(publishRecords)
    .leftJoin(
      snapshots,
      and(
        eq(snapshots.publishRecordId, publishRecords.id),
        eq(snapshots.userId, publishRecords.userId),
        eq(snapshots.socialAccountId, publishRecords.socialAccountId),
      ),
    )
    .where(
      and(
        eq(publishRecords.userId, account.userId),
        eq(publishRecords.socialAccountId, account.id),
        eq(publishRecords.platform, account.platform),
        eq(publishRecords.status, publishStatusSchema.enum.published),
        eq(publishRecords.platformUnavailable, false),
        isNotNull(publishRecords.platformPostId),
        sql`${effectivePublishedAt} >= ${cutoff}`,
      ),
    )
    .orderBy(publishRecords.id, desc(snapshots.collectedAt));
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row.postId) continue;
    const publishedAt = row.snapshotPublishedAt ?? row.publishedAt;
    if (publishedAt && publishedAt >= cutoff) ids.add(row.postId);
  }
  return [...ids];
}

async function backfillRows(
  db: Db,
  account: typeof socialAccounts.$inferSelect,
  now: Date,
) {
  const currentHour = utcHourStart(now);
  const windowStart = new Date(
    currentHour.getTime() - (backfillHours - 1) * hourMs,
  );
  const [earliest] = await db
    .select({ hourStart: socialAccountViewsHourly.hourStart })
    .from(socialAccountViewsHourly)
    .where(eq(socialAccountViewsHourly.socialAccountId, account.id))
    .orderBy(asc(socialAccountViewsHourly.hourStart))
    .limit(1);
  const earliestExisting = earliest
    ? earliest.hourStart.getTime()
    : Number.POSITIVE_INFINITY;
  const buckets: { hour: Date; beforeFirst: boolean }[] = [];
  for (let index = 0; index < backfillHours - 1; index++) {
    const hour = new Date(windowStart.getTime() + index * hourMs);
    buckets.push({ hour, beforeFirst: hour.getTime() < earliestExisting });
  }

  const earliestCutoff = new Date(
    buckets[0].hour.getTime() - viewWindowDays * dayMs,
  );
  const base = and(
    eq(snapshots.userId, account.userId),
    eq(snapshots.socialAccountId, account.id),
    isNotNull(snapshots.viewCount),
    sql`${effectivePublishedAt} >= ${earliestCutoff}`,
  );
  const workRows = await db
    .selectDistinctOn([publishRecords.id], {
      videoId: publishRecords.platformPostId,
      publishedAt: publishRecords.publishedAt,
      snapshotPublishedAt: snapshots.platformPublishedAt,
    })
    .from(publishRecords)
    .leftJoin(
      snapshots,
      and(
        eq(snapshots.publishRecordId, publishRecords.id),
        eq(snapshots.userId, publishRecords.userId),
        eq(snapshots.socialAccountId, publishRecords.socialAccountId),
      ),
    )
    .where(
      and(
        eq(publishRecords.userId, account.userId),
        eq(publishRecords.socialAccountId, account.id),
        eq(publishRecords.platform, account.platform),
        eq(publishRecords.status, publishStatusSchema.enum.published),
        eq(publishRecords.platformUnavailable, false),
        isNotNull(publishRecords.platformPostId),
        sql`coalesce(${snapshots.platformPublishedAt}, ${publishRecords.publishedAt}) >= ${earliestCutoff}`,
      ),
    )
    .orderBy(publishRecords.id, desc(snapshots.collectedAt));
  const publishedWorks = workRows
    .map((row) => ({
      videoId: row.videoId,
      publishedAt: row.snapshotPublishedAt ?? row.publishedAt,
    }))
    .filter((row): row is { videoId: string; publishedAt: Date } =>
      Boolean(row.videoId && row.publishedAt),
    );
  const before = await db
    .selectDistinctOn([snapshots.platformVideoId], {
      videoId: snapshots.platformVideoId,
      views: snapshots.viewCount,
      collectedAt: snapshots.collectedAt,
      publishedAt: effectivePublishedAt,
    })
    .from(snapshots)
    .innerJoin(publishRecords, publishedJoin)
    .where(and(base, lte(snapshots.collectedAt, windowStart)))
    .orderBy(snapshots.platformVideoId, desc(snapshots.collectedAt));
  const during = await db
    .select({
      videoId: snapshots.platformVideoId,
      views: snapshots.viewCount,
      collectedAt: snapshots.collectedAt,
      publishedAt: effectivePublishedAt,
    })
    .from(snapshots)
    .innerJoin(publishRecords, publishedJoin)
    .where(
      and(
        base,
        gt(snapshots.collectedAt, windowStart),
        lte(snapshots.collectedAt, now),
      ),
    )
    .orderBy(asc(snapshots.collectedAt));

  const latest = new Map<
    string,
    { views: bigint; collectedAt: Date; publishedAt: Date | null }
  >();
  const apply = (row: {
    videoId: string;
    views: bigint | string | null;
    collectedAt: Date;
    publishedAt: Date | string | null;
  }) => {
    const views = viewCount(row.views);
    if (views === null) return;
    const publishedAt = row.publishedAt ? new Date(row.publishedAt) : null;
    const current = latest.get(row.videoId);
    if (!current || current.collectedAt <= row.collectedAt)
      latest.set(row.videoId, {
        views,
        collectedAt: row.collectedAt,
        publishedAt,
      });
  };
  for (const row of before) apply(row);
  let cursor = 0;
  const rows: (typeof socialAccountViewsHourly.$inferInsert)[] = [];
  for (const bucket of buckets) {
    const hour = bucket.hour;
    const hourEnd = new Date(hour.getTime() + hourMs);
    while (cursor < during.length) {
      const row = during[cursor];
      if (row.collectedAt >= hourEnd || row.collectedAt > now) break;
      apply(row);
      cursor++;
    }
    const cutoff = new Date(hour.getTime() - viewWindowDays * dayMs);
    const eligibleWorks = publishedWorks.filter(
      (work) => work.publishedAt >= cutoff && work.publishedAt < hourEnd,
    );
    let total = 0n;
    let updatedAt = new Date(0);
    let latestCollectedAt = new Date(0);
    let included = 0;
    for (const entry of latest.values()) {
      if (entry.collectedAt > latestCollectedAt)
        latestCollectedAt = entry.collectedAt;
      if (!entry.publishedAt || entry.publishedAt < cutoff) continue;
      total += entry.views;
      included++;
      if (entry.collectedAt > updatedAt) updatedAt = entry.collectedAt;
    }
    if (bucket.beforeFirst) {
      if (!latest.size) continue;
      const missingEligible = eligibleWorks.some(
        (work) => !latest.has(work.videoId),
      );
      if (total === 0n && missingEligible) continue;
      rows.push({
        socialAccountId: account.id,
        hourStart: hour,
        views: included ? total : 0n,
        collectedAt: included ? updatedAt : latestCollectedAt,
      });
      continue;
    }
    if (included > 0 || eligibleWorks.length > 0) continue;
    rows.push({
      socialAccountId: account.id,
      hourStart: hour,
      views: 0n,
      collectedAt:
        latestCollectedAt.getTime() > 0 ? latestCollectedAt : hourEnd,
    });
  }
  return rows;
}

async function sumRecentViews(
  token: string,
  account: typeof socialAccounts.$inferSelect,
  ids: string[],
  signal: AbortSignal,
) {
  const size = account.platform === platformSchema.enum.tiktok ? 20 : 50;
  let total = 0n;
  let available = 0;
  for (let index = 0; index < ids.length; index += size) {
    signal.throwIfAborted();
    const batch = ids.slice(index, index + size);
    const views = await fetchVideoViews(
      account.platform,
      token,
      account.platformAccountId,
      batch,
      signal,
    );
    for (const id of batch) {
      const value = views.get(id);
      if (value === null || value === undefined) continue;
      total += value;
      available++;
    }
  }
  return available === ids.length ? total : null;
}

export async function refreshHourlyViews(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const accountId =
    typeof job.payload.socialAccountId === "string"
      ? job.payload.socialAccountId
      : null;
  const userId =
    typeof job.payload.userId === "string" ? job.payload.userId : null;
  const [account] =
    accountId && userId
      ? await db
          .select()
          .from(socialAccounts)
          .where(
            and(
              eq(socialAccounts.id, accountId),
              eq(socialAccounts.userId, userId),
            ),
          )
      : [];
  if (
    !account ||
    account.paused ||
    account.status !== socialAccountStatusSchema.enum.active
  ) {
    await withLease(db, job, async (tx) => {
      await settle(tx, job, jobState.succeeded);
    });
    return;
  }

  try {
    await withAccountToken(
      db,
      job,
      account,
      master,
      async (token, snapshot, scopes) => {
        const requiredScope =
          account.platform === platformSchema.enum.tiktok
            ? oauthPermissions.tiktok.videos
            : oauthPermissions.youtube.channel;
        if (!scopes?.includes(requiredScope)) {
          await withLease(db, job, async (tx) => {
            await settle(tx, job, jobState.cancelled);
          });
          return;
        }
        signal.throwIfAborted();
        const fetchedAt = new Date();
        const ids = await recentPublishedIds(
          db,
          account,
          new Date(fetchedAt.getTime() - viewWindowDays * dayMs),
        );
        const now = new Date();
        const backfill = await backfillRows(db, account, now);
        let current: typeof socialAccountViewsHourly.$inferInsert | null = null;
        if (!ids.length) {
          const [history] = await db
            .select({ hourStart: socialAccountViewsHourly.hourStart })
            .from(socialAccountViewsHourly)
            .where(eq(socialAccountViewsHourly.socialAccountId, account.id))
            .limit(1);
          if (history || backfill.length) {
            current = {
              socialAccountId: account.id,
              hourStart: utcHourStart(now),
              views: 0n,
              collectedAt: now,
            };
          }
        } else {
          const views = await sumRecentViews(token, account, ids, signal);
          if (views !== null) {
            current = {
              socialAccountId: account.id,
              hourStart: utcHourStart(now),
              views,
              collectedAt: now,
            };
          }
        }
        await withLease(db, job, async (tx) => {
          const [latest] = await tx
            .select({
              status: socialAccounts.status,
              paused: socialAccounts.paused,
              grantedScopes: socialAccounts.grantedScopes,
            })
            .from(socialAccounts)
            .where(and(eq(socialAccounts.id, account.id), snapshot))
            .for("share");
          if (
            !latest ||
            latest.paused ||
            latest.status !== socialAccountStatusSchema.enum.active ||
            !latest.grantedScopes?.includes(requiredScope)
          ) {
            await settle(tx, job, jobState.cancelled);
            return;
          }
          await backfillHourlyViewSnapshots(tx, backfill);
          if (current) await saveHourlyViewSnapshot(tx, current);
          await settle(tx, job, jobState.succeeded);
        });
      },
    );
  } catch (error) {
    if (!(error instanceof ReauthorizationRequired)) throw error;
    await withLease(db, job, async (tx) => {
      await settle(
        tx,
        job,
        jobState.failed,
        WORKER_FAILURE_CODES.REAUTHORIZATION_REQUIRED,
      );
    });
  }
}
