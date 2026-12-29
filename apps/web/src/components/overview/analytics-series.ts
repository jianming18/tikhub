import {
  accountMetricSchema,
  engagementRatePercent,
  type InsightMetric,
  kpiStatusSchema,
  type Platform,
  platformSchema,
  type SocialAccount,
  type trendResultSchema,
  utcDays,
  type VideoSummary,
} from "@tikhub/shared";
import type { z } from "zod";

type Trend = z.output<typeof trendResultSchema>;
type Metric = z.output<typeof accountMetricSchema>;

const { tiktok, youtube } = platformSchema.enum;

export const platformColors = {
  [tiktok]: "var(--color-chart-1)",
  [youtube]: "var(--color-chart-2)",
};

export function platformSeries(platform: Platform, previous = false) {
  return {
    color: platformColors[platform],
    strokeDasharray: previous ? "4 4" : undefined,
  };
}

function utcRows<T>(from: string, to: string, row: (date: string) => T) {
  return utcDays(from, to).map((date) => row(date));
}

function analyticsDays<T extends { date: string }>(
  from: string,
  to: string,
  rows: T[],
): (T | undefined)[] | undefined {
  if (!rows?.length) return undefined;
  const byDate = new Map(rows.map((row) => [row.date, row]));
  return utcRows(from, to, (date) => byDate.get(date));
}

export function closingChange(
  current: (number | null | undefined)[],
  previous: (number | null | undefined)[],
) {
  const end = current.at(-1),
    base = previous.at(-1);
  if (
    end == null ||
    base == null ||
    base <= 0 ||
    current.length !== previous.length ||
    current.some((n) => n == null) ||
    previous.some((n) => n == null)
  )
    return null;
  return (end - base) / base;
}

export function analyticsMetrics(
  accounts: Pick<SocialAccount, "id" | "platform">[],
  platform?: Platform,
  data?: Pick<Trend, "series" | "accountEnds">,
) {
  const platforms = platform
    ? [platform]
    : accounts.length
      ? accounts.map((a) => a.platform)
      : data?.series.length
        ? data.series.map((row) => row.platform)
        : platformSchema.options;
  const options = platforms.length > 0 ? accountMetricSchema.options : [];
  const available = options.filter(
    (key) =>
      data &&
      (data.series.some(
        (row) =>
          row.metric === key &&
          (row.summary?.total != null ||
            row.points.some((point) => point.value != null)),
      ) ||
        data.accountEnds?.some(
          (row) =>
            row.metric === key &&
            (row.summary?.total != null ||
              row.value.value != null ||
              row.change.value != null) &&
            accounts.some((a) => a.id === row.socialAccountId),
        )),
  );

  return { options, available };
}

export function engagementRate(
  video: Pick<
    VideoSummary,
    "metrics" | "platform" | "lastCollectedAt" | "shares"
  >,
) {
  const { views, likes, comments } = video.metrics;
  if (
    video.platform !== platformSchema.enum.tiktok ||
    !video.lastCollectedAt ||
    [views, likes, comments].some(
      (m) => m.collectedAt !== video.lastCollectedAt,
    )
  )
    return null;
  return engagementRatePercent({
    views: views.value,
    likes: likes.value,
    comments: comments.value,
    shares: video.shares,
  });
}

export function seriesFor(data: Trend, metric: Metric) {
  return data.series.filter((row) => row.metric === metric);
}

export function rowsFor(data: Trend, metric: Metric) {
  const rows = utcRows(
    data.from,
    data.to,
    (label): { label: string } & Partial<Record<Platform, number | null>> => ({
      label,
    }),
  );
  for (const series of seriesFor(data, metric)) {
    const days = analyticsDays(data.from, data.to, series.points);
    rows.forEach((row, index) => {
      row[series.platform] = days?.[index]?.value ?? null;
    });
  }
  return rows;
}

export function metricDomain(
  metric: Metric,
  values: number[],
): [number | "auto", number | "auto"] {
  if (metric !== accountMetricSchema.enum.followers || values.length === 0)
    return [0, "auto"];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, Math.round(max * 0.02), 1);
  const pad = Math.ceil(span * 0.15);
  return [Math.max(0, Math.floor(min - pad)), Math.ceil(max + pad)];
}

export function isIsolatedPoint(
  values: readonly (number | null)[],
  index: number,
) {
  return (
    values[index] != null &&
    values[index - 1] == null &&
    values[index + 1] == null
  );
}

export function hasIsolatedPoint(values: readonly (number | null)[]) {
  return values.some((_, index) => isIsolatedPoint(values, index));
}

type Sample = { value: number | null; status?: InsightMetric["status"] };

export function trendHint(series: readonly (readonly Sample[])[]) {
  // A line needs two comparable dates on the same series.
  const counts = series.map(
    (points) => points.filter((p) => p.value !== null).length,
  );
  if (counts.some((n) => n >= 2)) return null;
  if (counts.includes(1)) return "singleDay";
  const points = series.flat();
  const status = kpiStatusSchema.enum;
  if (points.some((p) => p.status === status.sync_failed))
    return "states.sync_failed";
  if (
    points.length &&
    points.every((p) => p.status === status.platform_unavailable)
  )
    return "states.platform_unavailable";
  return "noSamples";
}
