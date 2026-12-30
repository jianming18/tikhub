"use client";

import { useQueries } from "@tanstack/react-query";
import {
  utcDay,
  type VideoSummary,
  videoDetailSchema,
  videoMetricSchema,
} from "@tikhub/shared";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Line, LineChart } from "recharts";
import type { z } from "zod";
import { Button } from "@/components/shadcn/button";
import { type ChartConfig, ChartContainer } from "@/components/shadcn/chart";
import { SegmentedGroup, SegmentedItem } from "@/components/shadcn/radio-group";
import { Skeleton } from "@/components/shadcn/skeleton";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { formatMetric, utcTick } from "@/lib/overview-format";
import { workspaceQueryOptions } from "@/lib/workspace-api";
import {
  chartGrid,
  chartTooltip,
  chartXAxis,
  chartYAxis,
  lineTooltipCursor,
} from "./chart-parts";
import { PlatformMark } from "./platform-mark";

type Metric = z.output<typeof videoMetricSchema>;
type Detail = z.output<typeof videoDetailSchema>;
type AlignMode = "natural" | "relative";

const seriesColors = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
] as const;

function videoKey(
  v: Pick<VideoSummary, "socialAccountId" | "platformVideoId">,
) {
  return `${v.socialAccountId}:${v.platformVideoId}`;
}

function dayDiff(baseIso: string, date: string) {
  const pubDate = new Date(baseIso);
  if (!Number.isFinite(pubDate.valueOf())) return null;
  const start = parseISO(utcDay(pubDate));
  const end = parseISO(date);
  if (!Number.isFinite(start.valueOf()) || !Number.isFinite(end.valueOf()))
    return null;
  return differenceInCalendarDays(end, start);
}

export function VideoCompareDialog({
  videos,
  query,
  open,
  onClose,
}: {
  videos: VideoSummary[];
  query: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("Analytics");
  const i = useTranslations("Insights");
  const common = useTranslations("Business");
  const format = useFormatter();
  const locale = useLocale();

  const [metric, setMetric] = useState<Metric>(videoMetricSchema.enum.views);
  const [align, setAlign] = useState<AlignMode>("natural");

  const results = useQueries({
    queries: videos.map((video) => {
      const url = `/api/analytics/videos/${encodeURIComponent(video.socialAccountId)}/${encodeURIComponent(video.platformVideoId)}${query ? `?${query}` : ""}`;
      return {
        ...workspaceQueryOptions(url, videoDetailSchema),
        enabled: open,
      };
    }),
  });

  const details: Record<string, Detail> = {};
  const failedResults = results.map((result) => result.isError && !result.data);
  const failedCount = failedResults.filter(Boolean).length;
  results.forEach((result, idx) => {
    if (result.data) details[videoKey(videos[idx])] = result.data;
  });
  const loading = open && results.some((r) => r.isPending);
  const error = failedCount > 0 && Object.keys(details).length === 0;
  const retrying = results.some(
    (result, idx) => failedResults[idx] && result.isFetching,
  );

  function retryFailed() {
    results.forEach((result, idx) => {
      if (failedResults[idx]) void result.refetch();
    });
  }

  const missingPublished =
    align === "relative" &&
    videos.some(
      (v) => !(details[videoKey(v)]?.video.publishedAt ?? v.publishedAt),
    );

  const config: ChartConfig = Object.fromEntries(
    videos.map((v, idx) => [
      `s${idx}`,
      {
        label: v.title ?? v.platformVideoId,
        color: seriesColors[idx % seriesColors.length],
      },
    ]),
  );

  const axisSet = new Set<string | number>();
  const videoMaps = videos.map((v) => {
    const detail = details[videoKey(v)];
    const map = new Map<string | number, number | null>();
    const points =
      detail?.series.find((s) => s.metric === metric)?.points ?? [];
    const pub = detail?.video.publishedAt ?? v.publishedAt;
    for (const point of points) {
      if (align === "natural") {
        axisSet.add(point.date);
        map.set(point.date, point.value);
      } else if (pub) {
        const diff = dayDiff(pub, point.date);
        if (diff !== null && diff >= 0) {
          axisSet.add(diff);
          map.set(diff, point.value);
        }
      }
    }
    return map;
  });

  const sortedAxis = [...axisSet].sort((a, b) =>
    align === "natural"
      ? String(a).localeCompare(String(b))
      : Number(a) - Number(b),
  );

  const chartData = sortedAxis.map((x) => {
    const row: Record<string, string | number | null> = { x };
    videos.forEach((_, idx) => {
      row[`s${idx}`] = videoMaps[idx].get(x) ?? null;
    });
    return row;
  });

  return (
    <OverlayPanel
      sheet
      closeLabel={common("close")}
      open={open}
      onClose={onClose}
      size="lg"
      title={t("compareTitle")}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <SegmentedGroup
            aria-label={i("metric")}
            value={metric}
            onValueChange={(value) => {
              const parsed = videoMetricSchema.safeParse(value);
              if (parsed.success) setMetric(parsed.data);
            }}
          >
            {videoMetricSchema.options.map((m) => (
              <SegmentedItem key={m} value={m}>
                {i(`metrics.${m}`)}
              </SegmentedItem>
            ))}
          </SegmentedGroup>
          <SegmentedGroup
            aria-label={t("compareTitle")}
            value={align}
            onValueChange={(value) => {
              if (value === "natural" || value === "relative") setAlign(value);
            }}
          >
            {[
              { value: "natural", label: t("compareNatural") },
              { value: "relative", label: t("compareRelative") },
            ].map((item) => (
              <SegmentedItem key={item.value} value={item.value}>
                {item.label}
              </SegmentedItem>
            ))}
          </SegmentedGroup>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {videos.map((v, idx) => {
            const color = seriesColors[idx % seriesColors.length];
            const detail = details[videoKey(v)];
            const failed = failedResults[idx] ?? false;
            const latest =
              detail?.video.metrics[metric].value ?? v.metrics[metric].value;
            return (
              <div
                key={videoKey(v)}
                className="flex min-w-0 items-center gap-2 rounded-control border border-solid border-border px-3 py-2 text-xs tabular-nums"
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: color }}
                  aria-hidden
                />
                <PlatformMark platform={v.platform} />
                <span
                  className="min-w-0 flex-1 truncate"
                  title={v.title ?? v.platformVideoId}
                >
                  {v.title ?? v.platformVideoId}
                </span>
                {failed ? (
                  <span className="shrink-0 text-negative" role="status">
                    {t("compareFailed")}
                  </span>
                ) : (
                  <b
                    className="shrink-0"
                    title={latest == null ? undefined : format.number(latest)}
                  >
                    {latest == null ? "—" : formatMetric(latest, locale, true)}
                  </b>
                )}
              </div>
            );
          })}
        </div>

        {failedCount > 0 && !error && (
          <div
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-control border border-solid border-border px-3 py-2 text-xs"
            role="status"
          >
            <span className="min-w-0 text-negative">
              {t("comparePartialFailed")}
            </span>
            <Button
              size="sm"
              variant="outline"
              aria-busy={retrying}
              disabled={retrying}
              onClick={retryFailed}
            >
              {common("retry")}
            </Button>
          </div>
        )}

        {missingPublished && (
          <p className="m-0 text-xs text-muted-foreground">
            {t("compareNoPublished")}
          </p>
        )}

        {loading ? (
          <Skeleton className="h-[260px] w-full" />
        ) : error ? (
          <div className="flex flex-col items-center gap-3 py-12">
            <p className="m-0 text-center text-sm text-muted-foreground">
              {t("unavailable")}
            </p>
            <Button
              size="sm"
              variant="outline"
              aria-busy={retrying}
              disabled={retrying}
              onClick={retryFailed}
            >
              {common("retry")}
            </Button>
          </div>
        ) : chartData.length === 0 ? (
          <p className="m-0 py-12 text-center text-sm text-muted-foreground">
            {t("noData")}
          </p>
        ) : (
          <ChartContainer className="h-[280px]" config={config}>
            <LineChart
              accessibilityLayer
              data={chartData}
              margin={{ top: 8, bottom: 4, left: 4, right: 20 }}
            >
              {chartGrid()}
              {chartXAxis({
                dataKey: "x",
                minTickGap: 16,
                tickFormatter: (val) =>
                  align === "natural"
                    ? utcTick(String(val))
                    : t("compareDayN", { day: Number(val) }),
              })}
              {chartYAxis({ locale, width: 52 })}
              {chartTooltip({
                cursor: lineTooltipCursor,
                labelFormatter: (val) =>
                  align === "natural"
                    ? `${String(val)} UTC`
                    : t("compareDayN", { day: Number(val) }),
                formatter: (v) =>
                  v == null ? i("unavailable") : format.number(Number(v)),
              })}
              {videos.map((v, idx) => {
                const key = `s${idx}`;
                return (
                  <Line
                    key={videoKey(v)}
                    type="monotone"
                    dataKey={key}
                    name={v.title ?? v.platformVideoId}
                    stroke={seriesColors[idx % seriesColors.length]}
                    strokeWidth={2}
                    connectNulls={false}
                    isAnimationActive={false}
                    dot={chartData.length <= 2 ? { r: 3 } : false}
                  />
                );
              })}
            </LineChart>
          </ChartContainer>
        )}
      </div>
    </OverlayPanel>
  );
}
