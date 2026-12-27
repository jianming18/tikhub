"use client";

import type { adminOverviewSchema } from "@tikhub/shared";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";
import { Sparkline } from "@/components/admin/charts";
import { Badge } from "@/components/shadcn/badge";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/shadcn/chart";
import { Skeleton } from "@/components/shadcn/skeleton";
import { cn } from "@/lib/cn";
import { formatMetric } from "@/lib/overview-format";
import type { useWorkspaceQuery } from "@/lib/workspace-api";
import { CompactGroup } from "./admin-compact";
import { AdminStats } from "./admin-stats";
import type { tiersSchema } from "./admin-tiers";
import { ChartRefresh, Plot, useChartSnapshot } from "./chart-state";

export type UserSummary = ReturnType<
  typeof useWorkspaceQuery<typeof adminOverviewSchema>
>;
const tierColors = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-muted-foreground",
];
const chartLineColor = "var(--color-chart-1)";
const chartBarColor =
  "color-mix(in srgb, var(--color-chart-1) 45%, var(--color-panel))";

export function UsersOverview({
  summary,
  tiers: tierResult,
  action,
  selectedTierId,
  onSelectTier,
}: {
  action: React.ReactNode;
  summary: UserSummary;
  tiers: ReturnType<typeof useWorkspaceQuery<typeof tiersSchema>>;
  selectedTierId?: string;
  onSelectTier?: (tierId: string) => void;
}) {
  const tiers = useChartSnapshot("/api/admin/quota-tiers", tierResult);
  const t = useTranslations("AdminInsights.usersOverview");
  const locale = useLocale();
  const format = useFormatter();
  const insights = useTranslations("Insights");
  const count = (n?: number | null) => formatMetric(n ?? null, locale, true);
  const info = summary.data;
  const total = info?.totalUsers;
  const current = tiers.data?.find((tier) => tier.isDefault);
  const slices = (tiers.data ?? []).map((tier, index) => ({
    id: tier.id,
    name: tier.name,
    isDefault: tier.isDefault,
    value: tier.assignedUsers,
    barClass: tierColors[index % tierColors.length],
  }));
  const assigned = slices.reduce((sum, row) => sum + row.value, 0);
  const trend = info?.daily.map((row) => ({
    ...row,
    day: row.date.slice(5).replace("-", "/"),
  }));
  const latest = trend?.at(-1);
  return (
    <section
      aria-label={t("title")}
      className="min-w-0 overflow-hidden rounded-panel border border-solid border-border bg-panel"
    >
      <AdminStats borderless>
        <article>
          <b>{t("total")}</b>
          <div className="flex min-w-0 items-center flex-wrap justify-between gap-[4px]">
            <strong>{count(total)}</strong>
            {!trend && summary.loading && (
              <Skeleton style={{ width: "30%", height: 30 }} />
            )}
            {trend && (
              <Sparkline
                w="30%"
                h={30}
                data={trend.map((row) => row.registrations)}
                color={chartLineColor}
                curveType="monotone"
                fillOpacity={0.22}
              />
            )}
          </div>
          <small>
            {!info && summary.error
              ? insights("readError")
              : t("today", { count: count(latest?.registrations) })}
          </small>
        </article>
        <article>
          <b>{t("active")}</b>
          <strong>{count(latest?.activeUsers)}</strong>
          <small>{t("utc")}</small>
        </article>
        <article>
          <b>{t("share")}</b>
          <strong>
            {assigned && current
              ? format.number(current.assignedUsers / assigned, "percent")
              : "—"}
          </strong>
          <small>
            {current ? `${current.name} · ` : null}
            {t("free")}
          </small>
        </article>
        <article>
          <b>{t("week")}</b>
          <strong>
            {count(trend?.reduce((sum, row) => sum + row.registrations, 0))}
          </strong>
          <small>
            {trend && `${trend[0].day} – ${trend[trend.length - 1].day} · UTC`}
          </small>
        </article>
      </AdminStats>
      <CompactGroup
        label={[t("trend"), t("breakdown")].join(" · ")}
        error={summary.error || tiers.error}
      >
        <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] border-t border-solid border-border max-[76em]:grid-cols-1 [&>div]:min-w-0 [&>div]:p-[var(--panel-padding)] [&>div+div]:border-s [&>div+div]:border-solid [&>div+div]:border-border max-[76em]:[&>div+div]:border-s-0 max-[76em]:[&>div+div]:border-t">
          <div data-editor-panel="" className="min-w-0">
            <div className="mb-3 flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-base font-semibold">{t("trend")}</h3>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <span
                    className="size-2.5 shrink-0 rounded-[2px]"
                    style={{ background: chartBarColor }}
                    aria-hidden="true"
                  />
                  {t("registration")}
                </span>
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-0.5 w-3 shrink-0 rounded-full"
                    style={{ background: chartLineColor }}
                    aria-hidden="true"
                  />
                  {t("activity")}
                </span>
              </div>
            </div>
            <ChartRefresh query={summary} />
            <Plot query={summary} height={240}>
              {trend && (
                <ChartContainer
                  className="h-[240px]"
                  config={{
                    registrations: {
                      label: t("registration"),
                      color: chartBarColor,
                    },
                    activeUsers: {
                      label: t("activity"),
                      color: chartLineColor,
                    },
                  }}
                >
                  <ComposedChart
                    accessibilityLayer
                    data={trend}
                    margin={{ top: 5, bottom: 4, left: 4, right: 20 }}
                  >
                    <CartesianGrid
                      vertical={false}
                      stroke="var(--color-border)"
                      strokeDasharray="3 3"
                    />
                    <XAxis
                      dataKey="day"
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                      padding={{ left: 16, right: 16 }}
                      fontSize={12}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                      width={40}
                      fontSize={12}
                      tickFormatter={(value: number) =>
                        formatMetric(value, locale, true)
                      }
                    />
                    <ChartTooltip
                      isAnimationActive={false}
                      cursor={{
                        fill: "var(--color-muted)",
                        stroke: "var(--color-hover)",
                      }}
                      content={<ChartTooltipContent />}
                    />
                    <Bar
                      dataKey="registrations"
                      name={t("registration")}
                      fill={chartBarColor}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={44}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="activeUsers"
                      name={t("activity")}
                      stroke={chartLineColor}
                      strokeWidth={2}
                      dot
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ChartContainer>
              )}
            </Plot>
          </div>
          <div data-editor-panel="" className="min-w-0">
            <div className="mb-3 flex min-h-8 min-w-0 flex-wrap items-center justify-between gap-2">
              <h3 className="m-0 text-base font-semibold">{t("breakdown")}</h3>
              {action}
            </div>
            <ChartRefresh query={tiers} />
            <Plot query={tiers} height={240}>
              {tiers.data && (
                <div className="flex min-h-[240px] flex-col justify-center gap-3">
                  {slices.length ? (
                    slices.map((slice) => {
                      const ratio = assigned > 0 ? slice.value / assigned : 0;
                      const active = selectedTierId === slice.id;
                      const rowContent = (
                        <>
                          <div className="flex min-w-0 items-center justify-between gap-2 text-sm">
                            <span className="flex min-w-0 items-center gap-2 font-medium">
                              <span
                                className={cn(
                                  "size-2 shrink-0 rounded-full",
                                  slice.barClass,
                                )}
                                aria-hidden="true"
                              />
                              <span className="truncate">{slice.name}</span>
                              {slice.isDefault && <Badge>{t("default")}</Badge>}
                            </span>
                            <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                              <strong className="font-semibold text-foreground">
                                {count(slice.value)}
                              </strong>{" "}
                              · {format.number(ratio, "percent")}
                            </span>
                          </div>
                          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className={cn(
                                "h-full rounded-full transition-[width] duration-300",
                                slice.barClass,
                              )}
                              style={{
                                width: `${slice.value > 0 ? Math.max(ratio * 100, 2) : 0}%`,
                              }}
                            />
                          </div>
                        </>
                      );
                      return onSelectTier ? (
                        <button
                          key={slice.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onSelectTier(slice.id)}
                          className={cn(
                            "w-full cursor-pointer rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                            active && "border-primary/40 bg-selected",
                          )}
                        >
                          {rowContent}
                        </button>
                      ) : (
                        <div key={slice.id} className="px-1 py-1">
                          {rowContent}
                        </div>
                      );
                    })
                  ) : (
                    <div className="m-0 text-center text-sm text-muted-foreground">
                      {t("empty")}
                    </div>
                  )}
                </div>
              )}
            </Plot>
          </div>
        </div>
      </CompactGroup>
    </section>
  );
}
