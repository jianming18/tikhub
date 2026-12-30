import { type Db, mediaFiles, publishRecords } from "@tikhub/db";
import {
  accountMetricSchema,
  kpiStatusSchema,
  mediaFileStatusSchema,
  publishStatusSchema,
  shiftDay,
  type weeklyQuerySchema,
} from "@tikhub/shared";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lt,
  not,
  or,
  sql,
} from "drizzle-orm";
import type { z } from "zod";
import {
  aggregateMetrics,
  coverage,
  endPointDelta,
  metricStatus,
  snapshotMetric,
} from "./metrics.js";
import { type InsightAccount, insightAccounts } from "./scope.js";
import { accountColumns, accountSnapshots } from "./trends.js";
import {
  readWorks,
  summarizeWork,
  videoMetricMap,
  workDeltas,
} from "./videos.js";

export async function getWeeklyReport(
  db: Db,
  owner: string,
  query: z.output<typeof weeklyQuerySchema>,
) {
  return readWeeklyReport(
    db,
    query.scope === "all" ? null : owner,
    query.weekStart,
    await insightAccounts(db, owner, query),
  );
}

export async function readWeeklyReport(
  db: Db,
  owner: string | null,
  from: string,
  accounts: InsightAccount[],
) {
  const to = shiftDay(from, 7);
  const end = shiftDay(to, 7);
  const window = { from, to };
  const ids = accounts.map(({ id }) => id);
  const t = publishRecords;
  const m = mediaFiles;
  const state = publishStatusSchema.enum;
  const start = new Date(from);
  const next = new Date(to);
  const [snapshots, works, rows, unusedMedia] = await Promise.all([
    accountSnapshots(db, ids, to, from),
    readWorks(db, owner, accounts, window, undefined, true),
    db
      .select()
      .from(t)
      .where(
        and(
          owner === null ? undefined : eq(t.userId, owner),
          inArray(t.socialAccountId, ids),
          or(
            and(
              eq(t.status, state.published),
              eq(t.platformUnavailable, false),
              gte(t.publishedAt, start),
              lt(t.publishedAt, next),
            ),
            and(
              inArray(t.status, [state.failed, state.manual_review]),
              gte(t.updatedAt, start),
              lt(t.updatedAt, next),
            ),
            and(
              eq(t.status, state.queued),
              gte(t.scheduledAt, next),
              lt(t.scheduledAt, new Date(end)),
            ),
          ),
        ),
      )
      .orderBy(asc(t.scheduledAt), t.id),
    owner === null
      ? []
      : db
          .select({ id: m.id, name: m.originalFilename })
          .from(m)
          .where(
            and(
              eq(m.userId, owner),
              isNull(m.coverForId),
              eq(m.status, mediaFileStatusSchema.enum.ready),
              not(
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(t)
                    .where(and(eq(t.userId, owner), eq(t.mediaFileId, m.id))),
                ),
              ),
            ),
          )
          .orderBy(desc(m.createdAt), desc(m.id))
          .limit(10),
  ]);
  const byAccount = Map.groupBy(snapshots, (row) => row.socialAccountId);
  const byRecord = Map.groupBy(rows, (row) => row.socialAccountId);
  const byWork = Map.groupBy(works, (work) => work.account.id);
  const groups = accounts.map((account) => {
    const records = byRecord.get(account.id) ?? [];
    const accountRows = byAccount.get(account.id) ?? [];
    const eligible = byWork.get(account.id) ?? [];
    const comparisons = eligible.map((work) => ({
      work,
      deltas: workDeltas(work, window),
    }));
    const videoDeltas = videoMetricMap((key) => {
      const values = comparisons.map(({ deltas }) => deltas[key].metric);
      return {
        ...aggregateMetrics(values, false),
        eligibleCount: values.length,
        observedCount: values.filter(
          ({ status }) => status === metricStatus.available,
        ).length,
        missingCounts: Object.fromEntries(
          kpiStatusSchema
            .exclude(["available"])
            .options.map((status) => [
              status,
              values.filter((value) => value.status === status).length,
            ]),
        ),
      };
    });
    const accountChanges = accountMetricSchema.options.map(
      (key) =>
        [
          key,
          endPointDelta(
            accountRows,
            from,
            to,
            (row) => snapshotMetric(row, key, row[accountColumns[key]]),
            (row) => row[accountColumns[key]],
          ),
        ] as const,
    );
    const topVideos = comparisons
      .filter(({ deltas }) => deltas.views.metric.value !== null)
      .sort(
        (a, b) =>
          (b.deltas.views.metric.value ?? 0) -
          (a.deltas.views.metric.value ?? 0),
      )
      .slice(0, 3)
      .map(({ work }) => summarizeWork(work, window));
    return {
      platform: account.platform,
      socialAccountId: account.id,
      publishedCount: records.filter(({ status }) => status === state.published)
        .length,
      failedCount: records.filter(({ status }) => status === state.failed)
        .length,
      manualReviewCount: records.filter(
        ({ status }) => status === state.manual_review,
      ).length,
      videoDeltas,
      topVideos,
      accountDeltas: Object.fromEntries(
        accountChanges.map(([key, result]) => [key, result.metric]),
      ),
      coverage: coverage(
        [
          ...comparisons.flatMap(({ deltas }) =>
            Object.values(deltas).flatMap(({ dates }) => dates),
          ),
          ...accountChanges.flatMap(([, result]) => result.dates),
        ],
        [account.lastSyncedAt?.toISOString() ?? null],
      ),
      nextScheduled: records
        .filter(({ status }) => status === state.queued)
        .map((row) => ({
          kind: "upcoming" as const,
          publishRecordId: row.id,
          socialAccountId: row.socialAccountId,
          mediaFileId: row.mediaFileId,
          status: row.status,
          scheduledAt: row.scheduledAt?.toISOString() ?? null,
          updatedAt: row.updatedAt.toISOString(),
        })),
    };
  });
  return { ...window, groups, unusedMedia };
}
