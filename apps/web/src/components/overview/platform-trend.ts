import { type InsightMetric, kpiStatusSchema } from "@tikhub/shared";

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
