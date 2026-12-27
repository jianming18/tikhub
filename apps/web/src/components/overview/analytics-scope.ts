import type { accountMetricSchema, overviewRangeSchema } from "@tikhub/shared";
import {
  insightDatesSchema,
  insightRangeSchema,
  insightWindow,
  platformSchema,
  videoMetricSchema,
  videoRankSchema,
} from "@tikhub/shared";
import type { z } from "zod";

export function analyticsHref(
  range: z.output<typeof overviewRangeSchema>,
  scope: string,
  metric?: z.output<typeof accountMetricSchema>,
) {
  const params = new URLSearchParams(scope);
  params.set("view", "analytics");
  params.set("range", range);
  if (metric) params.set("metric", metric);
  return `/overview?${params}`;
}

export function analyticsScope(params: Pick<URLSearchParams, "get">) {
  const platform = platformSchema.safeParse(params.get("platform")).data;
  const account = params.get("socialAccountId") || undefined;
  const range =
    insightRangeSchema.safeParse(params.get("range")).data ??
    insightRangeSchema.enum["30d"];
  const scope = new URLSearchParams();
  if (platform) scope.set("platform", platform);
  if (account) scope.set("socialAccountId", account);
  const custom = insightDatesSchema.safeParse({
    from: params.get("from"),
    to: params.get("to"),
  }).data;
  const rankBy =
    videoRankSchema.safeParse(params.get("rankBy")).data ??
    videoMetricSchema.enum.views;
  const dates =
    custom?.from && custom.to
      ? { from: custom.from, to: custom.to }
      : insightWindow({}, Number.parseInt(range, 10));
  const query = new URLSearchParams(scope);
  query.set("from", dates.from);
  query.set("to", dates.to);
  const videos = new URLSearchParams(query);
  videos.set("rankBy", rankBy);
  return {
    scope: scope.toString(),
    account,
    platform,
    range,
    custom,
    dates,
    rankBy,
    query: query.toString(),
    videos: videos.toString(),
  };
}
