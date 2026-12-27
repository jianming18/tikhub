import {
  type InsightMetric,
  kpiStatusSchema,
  storedKpiStatusSchema,
} from "@tikhub/shared";

export const metricStatus = kpiStatusSchema.enum;
export const unavailable = (
  status: Exclude<
    InsightMetric["status"],
    "available"
  > = metricStatus.insufficient_snapshots,
  at?: Date,
): InsightMetric => ({
  value: null,
  status,
  collectedAt: at?.toISOString() ?? null,
});

type Snapshot = {
  metricDate: string;
  collectedAt: Date;
  metricStates: Record<string, string>;
};

export function snapshotMetric(
  row: Snapshot | undefined,
  key: string,
  value: bigint | null | undefined,
): InsightMetric {
  if (!row) return unavailable();
  if (value !== null && value !== undefined)
    return {
      status: metricStatus.available,
      value: Number(value),
      collectedAt: row.collectedAt.toISOString(),
    };
  const state = storedKpiStatusSchema.safeParse(row.metricStates[key]);
  return unavailable(
    state.success && state.data === metricStatus.sync_failed
      ? metricStatus.sync_failed
      : metricStatus.platform_unavailable,
    row.collectedAt,
  );
}

export function aggregateMetrics(
  values: InsightMetric[],
  complete: boolean,
): InsightMetric {
  const observed = values.filter(
    (value) => value.status === metricStatus.available,
  );
  const recent = (rows: InsightMetric[]) =>
    rows
      .map(({ collectedAt }) => collectedAt ?? "")
      .sort()
      .at(-1) || null;
  if (observed.length && (!complete || observed.length === values.length))
    return {
      status: metricStatus.available,
      value: observed.reduce((sum, { value }) => sum + value, 0),
      collectedAt: recent(observed),
    };
  for (const reason of [
    metricStatus.sync_failed,
    metricStatus.platform_unavailable,
  ]) {
    const missing = values.filter((value) => value.status === reason);
    if (missing.length)
      return { status: reason, value: null, collectedAt: recent(missing) };
  }
  return unavailable();
}

export function endPointDelta<T extends Snapshot>(
  rows: T[],
  from: string,
  to: string,
  metric: (row: T) => InsightMetric,
  exact: (row: T) => bigint | null,
) {
  let baseline: T | undefined;
  let closing: T | undefined;
  let latest: T | undefined;
  let latestBefore: T | undefined;
  for (const row of rows) {
    if (row.metricDate >= to) continue;
    if (
      row.metricDate >= from &&
      (!latest || latest.metricDate < row.metricDate)
    )
      latest = row;
    if (
      row.metricDate < from &&
      (!latestBefore || latestBefore.metricDate < row.metricDate)
    )
      latestBefore = row;
    if (exact(row) === null) continue;
    if (row.metricDate < from) {
      if (!baseline || baseline.metricDate < row.metricDate) baseline = row;
    } else if (!closing || closing.metricDate < row.metricDate) closing = row;
  }
  if (!closing && latest) return { metric: metric(latest), dates: [] };
  if (!closing) return { metric: unavailable(), dates: [] };
  if (!baseline)
    return {
      metric: latestBefore ? metric(latestBefore) : unavailable(),
      dates: [],
    };
  const start = exact(baseline);
  const end = exact(closing);
  if (start === null || end === null)
    return { metric: unavailable(), dates: [] };
  return {
    metric: {
      status: metricStatus.available,
      value: Number(end - start),
      collectedAt: closing.collectedAt.toISOString(),
    } satisfies InsightMetric,
    dates: [baseline.metricDate, closing.metricDate],
  };
}

export function coverage(dates: string[], sync: (string | null)[]) {
  const sorted = dates.toSorted();
  return {
    availableFrom: sorted[0] ?? null,
    availableTo: sorted.at(-1) ?? null,
    lastSyncedAt:
      sync
        .filter((date) => date !== null)
        .sort()
        .at(-1) ?? null,
  };
}
