import {
  accountMetricSchema,
  engagementRatePercent,
  type Platform,
  platformSchema,
  type SocialAccount,
  type trendResultSchema,
  type VideoSummary,
} from "@tikhub/shared";
import type { z } from "zod";

type Trend = z.output<typeof trendResultSchema>;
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
