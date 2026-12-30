"use client";

import type { trendResultSchema } from "@tikhub/shared";
import { useFormatter, useTranslations } from "next-intl";
import { useId } from "react";
import { Area, AreaChart, YAxis } from "recharts";
import type { z } from "zod";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/shadcn/chart";
import { Skeleton } from "@/components/shadcn/skeleton";
import { AnalyticsTable } from "./analytics-table";

type Activity = NonNullable<
  NonNullable<z.output<typeof trendResultSchema>["analytics"]>["activity"]
>;

const hours = Array.from({ length: 24 }, (_, h) => h);
const dayIndices = [0, 1, 2, 3, 4, 5, 6] as const;

export function PublishActivity({
  activity,
  timeZone,
  loading,
  error,
}: {
  activity?: Activity;
  timeZone?: string;
  loading: boolean;
  error: boolean;
}) {
  const t = useTranslations("Analytics");
  const f = useFormatter();
  const baseId = useId().replace(/:/g, "");
  const slots = activity?.slots ?? [];
  const slotMap = new Map(slots.map((s) => [`${s.day}:${s.hour}`, s]));
  const total = activity?.sampleCount ?? 0;
  const maxCount = slots.reduce((max, s) => Math.max(max, s.count), 0);

  const chartConfig = {
    count: {
      label: t("activity"),
      color: "var(--color-chart-1)",
    },
  } satisfies ChartConfig;

  return (
    <section className="scrollbar-none flex h-full min-h-0 min-w-0 flex-col overflow-y-auto overscroll-contain rounded-panel border border-solid border-border bg-panel p-5 print:break-inside-avoid [&_h2]:m-0 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-[1.55]">
      <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-[6px]">
          <h2>{t("activity")}</h2>
          {activity && total > 0 && (
            <AnalyticsTable
              title={t("activity")}
              columns={[
                t("hour"),
                ...dayIndices.map((day) => t(`weekdays.${day}`)),
              ]}
              rows={hours.map((hour) => [
                `${String(hour).padStart(2, "0")}:00`,
                ...dayIndices.map((day) =>
                  f.number(slotMap.get(`${day}:${hour}`)?.count ?? 0),
                ),
              ])}
              note={timeZone ? t("activityNote", { timeZone }) : ""}
            />
          )}
        </div>
        {timeZone && (
          <span className="text-xs text-muted-foreground">
            {t("activityNote", { timeZone })}
          </span>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-[196px] w-full" />
      ) : error ? (
        <p className="m-0 py-8 text-center text-sm text-muted-foreground">
          {t("unavailable")}
        </p>
      ) : !activity || total === 0 ? (
        <p className="m-0 py-8 text-center text-sm text-muted-foreground">
          {t("emptyActivity")}
        </p>
      ) : (
        <section
          className="flex min-h-[216px] flex-1 flex-col pt-1"
          aria-label={t("activity")}
        >
          <div className="relative flex flex-1 flex-col gap-1.5">
            {dayIndices.map((day) => {
              const weekday = t(`weekdays.${day}`);
              const gradientId = `publish-activity-row-${baseId}-${day}`;
              const rows = hours.map((hour) => {
                const count = slotMap.get(`${day}:${hour}`)?.count ?? 0;
                return {
                  label: `${weekday} ${String(hour).padStart(2, "0")}:00`,
                  count,
                };
              });

              return (
                <div
                  key={day}
                  className="flex min-h-[26px] flex-1 items-center pr-2"
                >
                  <span className="w-10 shrink-0 pr-2 text-right text-[11px] leading-none text-muted-foreground">
                    {weekday}
                  </span>
                  <div className="h-full min-w-0 flex-1 border-b border-solid border-border/70">
                    <ChartContainer
                      className="h-full w-full"
                      config={chartConfig}
                    >
                      <AreaChart
                        accessibilityLayer
                        data={rows}
                        margin={{ top: 4, right: 0, bottom: 0, left: 0 }}
                      >
                        <defs>
                          <linearGradient
                            id={gradientId}
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="5%"
                              stopColor="var(--color-count)"
                              stopOpacity={0.28}
                            />
                            <stop
                              offset="95%"
                              stopColor="var(--color-count)"
                              stopOpacity={0.04}
                            />
                          </linearGradient>
                        </defs>
                        <YAxis hide domain={[0, Math.max(maxCount, 1)]} />
                        <ChartTooltip
                          cursor={{
                            stroke: "var(--color-border)",
                            strokeDasharray: "3 3",
                          }}
                          content={
                            <ChartTooltipContent
                              indicator="line"
                              labelFormatter={(_, payload) =>
                                String(payload?.[0]?.payload?.label ?? "")
                              }
                              formatter={(value) =>
                                total > 0
                                  ? t("activityDetail", {
                                      count: value,
                                      total,
                                      percent: f.number(
                                        value / total,
                                        "percent",
                                      ),
                                    })
                                  : f.number(value)
                              }
                            />
                          }
                        />
                        <Area
                          type="monotone"
                          dataKey="count"
                          stroke="var(--color-count)"
                          strokeWidth={1.5}
                          fill={`url(#${gradientId})`}
                          isAnimationActive={false}
                          dot={false}
                          activeDot={{ r: 3.5 }}
                        />
                      </AreaChart>
                    </ChartContainer>
                  </div>
                </div>
              );
            })}
          </div>

          <div
            className="relative mt-2 h-4 shrink-0 pl-10 pr-2"
            aria-hidden="true"
          >
            <div className="relative h-full w-full">
              {hours.map((hour) => (
                <span
                  key={hour}
                  className={[
                    "absolute top-0 whitespace-nowrap text-[10px] leading-none tabular-nums",
                    hour === 0
                      ? "translate-x-0"
                      : hour === 23
                        ? "-translate-x-full"
                        : "-translate-x-1/2",
                    hour % 6 === 0
                      ? "font-medium text-foreground"
                      : "text-muted-foreground",
                  ].join(" ")}
                  style={{ left: `${(hour / 23) * 100}%` }}
                >
                  {String(hour).padStart(2, "0")}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}
    </section>
  );
}
