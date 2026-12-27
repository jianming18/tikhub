import {
  type Db,
  mediaFiles,
  publishRecords,
  saveVideoSnapshots,
  snapshotStates,
  videoPerformanceSnapshots as snapshots,
  type socialAccounts,
  type Transaction,
} from "@tikhub/db";
import {
  fetchPublicPage,
  fetchVideoMetrics,
  PlatformRequestError,
} from "@tikhub/platforms";
import {
  type PlatformVideoDetails,
  platformSchema,
  publishStatusSchema,
  utcDay,
} from "@tikhub/shared";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  notExists,
  sql,
} from "drizzle-orm";

type Account = typeof socialAccounts.$inferSelect;
const empty = { viewCount: null, likeCount: null, commentCount: null };
type Counts = {
  viewCount: bigint | null;
  likeCount: bigint | null;
  commentCount: bigint | null;
  shareCount?: bigint | null;
  platformDetails?: PlatformVideoDetails;
  platformTitle?: string | null;
  platformPublishedAt?: Date | null;
};

function eligible(account: Account) {
  const t = publishRecords;
  return and(
    eq(t.userId, account.userId),
    eq(t.socialAccountId, account.id),
    eq(t.platform, account.platform),
    eq(t.status, publishStatusSchema.enum.published),
    isNotNull(t.platformPostId),
  );
}

async function* videoPages(
  db: Db | Transaction,
  account: Account,
  includeHidden = true,
) {
  const t = publishRecords;
  let cursor: string | undefined;
  const size = 500;
  for (;;) {
    const rows = await db
      .selectDistinct({ id: t.platformPostId })
      .from(t)
      .where(
        and(
          eligible(account),
          includeHidden ? undefined : eq(t.platformUnavailable, false),
          cursor === undefined ? undefined : gt(t.platformPostId, cursor),
        ),
      )
      .orderBy(asc(t.platformPostId))
      .limit(size);
    const ids = rows.flatMap((row) => (row.id ? [row.id] : []));
    if (ids.length) yield ids;
    if (rows.length < size) return;
    cursor = rows.at(-1)?.id ?? undefined;
  }
}

// Recheck old external IDs independently of list pagination. A missing list entry alone proves nothing.
async function oldestExternal(db: Db, account: Account) {
  const s = snapshots;
  const rows = await db
    .select({ id: s.platformVideoId })
    .from(s)
    .where(
      and(
        eq(s.userId, account.userId),
        eq(s.socialAccountId, account.id),
        eq(s.platform, account.platform),
        notExists(
          db
            .select({ id: publishRecords.id })
            .from(publishRecords)
            .where(
              and(
                eligible(account),
                eq(publishRecords.platformPostId, s.platformVideoId),
              ),
            ),
        ),
      ),
    )
    .groupBy(s.platformVideoId)
    .orderBy(sql`max(${s.collectedAt})`, s.platformVideoId)
    .limit(account.platform === platformSchema.enum.tiktok ? 20 : 50);
  return rows.map((row) => row.id);
}

export async function* collectAccountVideos(
  db: Db,
  account: Account,
  token: string,
  signal: AbortSignal,
) {
  // Refresh local works even while a long historical scan is still in progress.
  const authorized =
    account.platform !== platformSchema.enum.tiktok ||
    !!account.grantedScopes?.includes("video.list");
  for await (const ids of videoPages(db, account, authorized)) {
    yield {
      ...(await collectPage(account, token, signal, ids)),
      nextCursor: undefined,
    };
  }
  if (!authorized) return;
  const external = await oldestExternal(db, account);
  if (external.length)
    yield {
      ...(await collectPage(account, token, signal, external)),
      nextCursor: undefined,
    };
  if (
    account.platform === platformSchema.enum.youtube &&
    !account.platformProfile?.uploadsPlaylist
  )
    return;
  // Bound work per lease. Always refresh the newest page and resume older pages from the committed cursor.
  let cursor: string | null = null;
  const visited = new Set<string>();
  for (let page = 0; page < 5; page++) {
    signal.throwIfAborted();
    if (cursor) visited.add(cursor);
    let rejected = false;
    const result: { next: string | null; items: Map<string, Counts> } =
      await fetchPublicPage(
        account.platform,
        token,
        account.platformAccountId,
        account.platformProfile?.uploadsPlaylist,
        cursor,
        signal,
      ).catch((error) => {
        // Only restart a rejected continuation. Never retry auth failures or throttling as pagination.
        if (
          cursor &&
          error instanceof PlatformRequestError &&
          error.status === 400 &&
          (error.code === "invalidPageToken" || error.code === "invalid_params")
        ) {
          rejected = true;
          return {
            next: null,
            items: new Map<string, Counts>(),
          };
        }
        throw error;
      });

    const next: string | null =
      page === 0 && result.next && account.videoCursor
        ? account.videoCursor
        : result.next;
    const repeated = next !== null && visited.has(next);
    const at = new Date();
    const samples = new Map<
      string,
      { counts: Counts; failed: boolean; at: Date }
    >();
    for (const [id, counts] of result.items)
      samples.set(id, { counts, at, failed: false });
    yield { samples, missing: [], nextCursor: repeated ? null : next };
    if (rejected) throw new Error("Rejected platform cursor");
    if (repeated) throw new Error("Repeated platform cursor");
    if (!next) break;
    cursor = next;
  }
}

async function collectPage(
  account: Account,
  token: string,
  signal: AbortSignal,
  ids: string[],
) {
  const samples = new Map<
    string,
    { counts: Counts; failed: boolean; at: Date }
  >();
  const tiktok = account.platform === platformSchema.enum.tiktok;
  const batchSize = tiktok ? 20 : 50;
  const missing: string[] = [];
  for (let index = 0; index < ids.length; index += batchSize) {
    signal.throwIfAborted();
    const batch = ids.slice(index, index + batchSize);
    const response =
      !tiktok || account.grantedScopes?.includes("video.list")
        ? await fetchVideoMetrics(
            account.platform,
            token,
            account.platformAccountId,
            batch,
            signal,
          )
        : undefined;
    const at = new Date();
    for (const id of batch) {
      const counts = response?.get(id);
      if (response && !counts) missing.push(id);
      else samples.set(id, { counts: counts ?? empty, failed: false, at });
    }
  }
  return { samples, missing };
}

export async function persistAccountVideos(
  tx: Transaction,
  account: Account,
  collected: Awaited<ReturnType<typeof collectPage>>,
) {
  const t = publishRecords;
  const m = mediaFiles;
  const ids = [...collected.samples.keys()];
  // Preserve the original publication and quota history. Only a successful targeted lookup may hide a work.
  if (collected.missing.length) {
    await tx
      .delete(snapshots)
      .where(
        and(
          eq(snapshots.userId, account.userId),
          eq(snapshots.socialAccountId, account.id),
          inArray(snapshots.platformVideoId, collected.missing),
        ),
      );
    await tx
      .update(t)
      .set({ platformUnavailable: true })
      .where(
        and(
          eligible(account),
          inArray(t.platformPostId, collected.missing),
          eq(t.platformUnavailable, false),
        ),
      );
  }
  const visible = ids.filter(
    (id) => collected.samples.get(id)?.counts.platformDetails,
  );
  if (visible.length)
    await tx
      .update(t)
      .set({ platformUnavailable: false })
      .where(
        and(
          eligible(account),
          inArray(t.platformPostId, visible),
          eq(t.platformUnavailable, true),
        ),
      );

  if (!ids.length) return;
  const records = await tx
    .select({ id: t.id, video: t.platformPostId, mediaId: m.id })
    .from(t)
    .innerJoin(m, and(eq(m.userId, account.userId), eq(m.id, t.mediaFileId)))
    .where(and(eligible(account), inArray(t.platformPostId, ids)))
    .orderBy(desc(t.publishedAt), desc(t.id))
    .for("key share", { of: [t, m] });
  const linked = new Map<string, (typeof records)[number]>();
  for (const record of records)
    if (record.video && !linked.has(record.video))
      linked.set(record.video, record);
  const rows = ids.map((id) => {
    const sample = collected.samples.get(id);
    if (!sample) throw new Error("Missing video sample");
    const { counts, at, failed } = sample;
    const match = linked.get(id);
    return {
      socialAccountId: account.id,
      userId: account.userId,
      platform: account.platform,
      platformVideoId: id,
      mediaFileId: match?.mediaId ?? null,
      publishRecordId: match?.id ?? null,
      metricDate: utcDay(at),
      collectedAt: at,
      ...counts,
      ...snapshotStates(
        {
          views: counts.viewCount,
          likes: counts.likeCount,
          comments: counts.commentCount,
        },
        failed,
      ),
    };
  });
  await saveVideoSnapshots(tx, rows);
}

export async function persistFailedVideos(
  tx: Transaction,
  account: Account,
  at: Date,
) {
  for await (const ids of videoPages(tx, account, false)) {
    await persistAccountVideos(tx, account, {
      missing: [],
      samples: new Map(
        ids.map((id) => [id, { counts: empty, failed: true, at }]),
      ),
    });
  }
}
