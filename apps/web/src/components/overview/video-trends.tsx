"use client";

import { type videoDetailSchema, videoMetricSchema } from "@tikhub/shared";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import type { z } from "zod";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/shadcn/chart";
import { SegmentedGroup, SegmentedItem } from "@/components/shadcn/radio-group";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";
import { TableViewport } from "@/components/shadcn/workspace-elements";
import { formatMetric, utcTick } from "@/lib/overview-format";
import { hasIsolatedPoint } from "./platform-trend";

type Metric = z.output<typeof videoMetricSchema>;

export function VideoTrends({
  detail,
}: {
  detail: z.output<typeof videoDetailSchema>;
}) {
  const t = useTranslations("Insights");
  const format = useFormatter();
  const locale = useLocale();
  const [active, setActive] = useState<Metric>(videoMetricSchema.enum.views);

  const series = videoMetricSchema.options.map((metric) => ({
    metric,
    points: detail.series.find((s) => s.metric === metric)?.points ?? [],
  }));
  const dates = [
    ...new Set(series.flatMap((s) => s.points.map((p) => p.date))),
  ].sort();
  const rows = series.map(
    ({ points }) => new Map(points.map((point) => [point.date, point])),
  );

  const current = series.find((s) => s.metric === active) ?? series[0];
  const chartData = dates.map((date) => {
    const point = current.points.find((p) => p.date === date);
    return { date, value: point?.value ?? null };
  });
  const values = chartData.map((d) => d.value);
  const availableCount = values.filter((v) => v !== null).length;

  return (
    <div className="gap-3 flex min-w-0 flex-col">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <p className="font-semibold m-0 text-sm">{t("dailyTotals")}</p>
          <span className="text-muted-foreground text-xs">
            {t("availableDays", {
              count: availableCount,
              total: dates.length,
            })}
          </span>
        </div>
        <SegmentedGroup
          aria-label={t("metric")}
          value={active}
          onValueChange={(value) => {
            const parsed = videoMetricSchema.safeParse(value);
            if (parsed.success) setActive(parsed.data);
          }}
        >
          {videoMetricSchema.options.map((metric) => (
            <SegmentedItem key={metric} value={metric}>
              {t(`metrics.${metric}`)}
            </SegmentedItem>
          ))}
        </SegmentedGroup>
      </div>

      {dates.length > 0 && (
        <ChartContainer
          className="h-[200px]"
          config={{
            value: {
              label: t(`metrics.${active}`),
              color: "var(--color-chart-1)",
            },
          }}
        >
          <LineChart
            accessibilityLayer
            data={chartData}
            margin={{ top: 8, bottom: 4, left: 4, right: 20 }}
          >
            <CartesianGrid vertical={false} stroke="var(--color-border)" />
            <XAxis
              dataKey="date"
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
              padding={{ left: 16, right: 16 }}
              fontSize={11}
              minTickGap={14}
              tickFormatter={utcTick}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={48}
              fontSize={11}
              allowDecimals={false}
              tickFormatter={(v: number) => formatMetric(v, locale, true)}
            />
            <ChartTooltip
              isAnimationActive={false}
              filterNull={false}
              cursor={{
                stroke: "var(--color-hover)",
                strokeDasharray: "3 3",
              }}
              content={
                <ChartTooltipContent
                  labelFormatter={(v) => `${String(v)} UTC`}
                  formatter={(v) =>
                    v == null ? t("unavailable") : format.number(Number(v))
                  }
                />
              }
            />
            <Line
              type="monotone"
              dataKey="value"
              name={t(`metrics.${active}`)}
              stroke="var(--color-chart-1)"
              strokeWidth={2}
              connectNulls={false}
              isAnimationActive={false}
              dot={
                availableCount <= 2 || hasIsolatedPoint(values)
                  ? { r: 3 }
                  : false
              }
            />
          </LineChart>
        </ChartContainer>
      )}

      {dates.length > 0 && (
        <div className="grid min-w-0 gap-2">
          <div className="min-w-0 border-t border-solid border-border pt-2">
            <div className="py-2 text-sm font-semibold">{t("samples")}</div>
            <div className="min-w-0 py-2">
              <TableViewport
                minWidth={410}
                tabIndex={0}
                role="region"
                aria-label={t("dailyTotals")}
              >
                <table className="w-full border-collapse text-left text-sm tabular-nums">
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t("sampleDate")}</TableHead>
                      {series.map((s) => (
                        <TableHead
                          className="text-right"
                          scope="col"
                          key={s.metric}
                        >
                          {t(`metrics.${s.metric}`)}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dates.map((date) => (
                      <TableRow key={date}>
                        <TableHead scope="row">{date}</TableHead>
                        {series.map(({ metric }, i) => {
                          const point = rows[i].get(date);
                          return (
                            <TableCell className="text-right" key={metric}>
                              {!point
                                ? t("unavailable")
                                : point.value === null
                                  ? t(`states.${point.status}`)
                                  : format.number(point.value)}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </table>
              </TableViewport>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
