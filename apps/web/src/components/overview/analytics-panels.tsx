import { IconCheck } from "@tabler/icons-react";
import {
  type AnalyticsAccount,
  accountMetricSchema,
  type Platform,
  platformSchema,
  type SocialAccount,
  shiftDay,
  trendResultSchema,
  utcDay,
} from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";
import type { z } from "zod";
import { Badge } from "@/components/shadcn/badge";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/shadcn/chart";
import { SegmentedGroup, SegmentedItem } from "@/components/shadcn/radio-group";
import { Skeleton } from "@/components/shadcn/skeleton";
import { Avatar } from "@/components/shadcn/workspace-elements";
import { ToggleField } from "@/components/shadcn/workspace-fields";
import {
  platformColors as colors,
  PlatformSeriesKey,
  platformSeries,
} from "@/components/workspace/platform-series";
import { formatMetric, utcTick } from "@/lib/overview-format";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { updateSearch } from "@/lib/workspace-search";
import { analyticsDays, closingChange, utcRows } from "./analytics-days";
import { analyticsMetrics } from "./analytics-metrics";
import { AnalyticsTable } from "./analytics-table";
import { EmptyPanel } from "./insight-placeholder";
import { InsightState } from "./insight-ui";
import { isolatedDots } from "./mini-trend";
import { PlatformMark } from "./platform-mark";
import { hasIsolatedPoint, trendHint } from "./platform-trend";

type Trend = z.output<typeof trendResultSchema>;
type Metric = z.output<typeof accountMetricSchema>;
type PanelAccount = Pick<
  SocialAccount,
  "id" | "displayName" | "avatarUrl" | "platform"
> & {
  owner?: AnalyticsAccount["owner"];
};
type Props = {
  data: Trend;
  scope: string;
  names: Map<string, string>;
  accounts: PanelAccount[];
};
function DeltaBadge({
  value,
  platform,
  kind = "number",
}: {
  value: number | null | undefined;
  platform: Platform;
  kind?: "number" | "percent";
}) {
  const f = useFormatter();
  const locale = useLocale();
  if (value == null) {
    return <span className="ml-auto text-xs text-muted-foreground">—</span>;
  }
  const text =
    kind === "percent"
      ? f.number(value, "percent", { signDisplay: "exceptZero" })
      : formatMetric(value, locale, true, "exceptZero");
  // Keep YouTube self-computed derived percentages neutral until policy approval is confirmed.
  if (platform === platformSchema.enum.youtube) {
    return (
      <Badge className="ml-auto rounded-full px-2 py-0.5 text-[11px] text-muted-foreground tabular-nums">
        {text}
      </Badge>
    );
  }
  const roundedZero =
    value === 0 ||
    (kind === "percent" ? !/[+\-−]/.test(text) : Math.round(value) === 0);
  if (roundedZero) {
    return (
      <Badge className="ml-auto rounded-full px-2 py-0.5 text-[11px] text-muted-foreground tabular-nums">
        {text}
      </Badge>
    );
  }
  const positive = value > 0;
  return (
    <Badge
      className={
        positive
          ? "ml-auto gap-0.5 rounded-full bg-positive-muted px-2 py-0.5 text-[11px] text-positive tabular-nums"
          : "ml-auto gap-0.5 rounded-full bg-negative-muted px-2 py-0.5 text-[11px] text-negative tabular-nums"
      }
    >
      <span aria-hidden="true">{positive ? "↑" : "↓"}</span>
      {text}
    </Badge>
  );
}

function seriesFor(data: Trend, metric: Metric) {
  return data.series.filter((row) => row.metric === metric);
}
type PanelProps = Omit<Props, "data"> & {
  disconnected: boolean;
  data?: Trend;
  platform?: Platform;
  loading: boolean;
  error: boolean;
};
export function AnalyticsPanels(props: PanelProps) {
  const { data } = props;
  const t = useTranslations("Analytics"),
    i = useTranslations("Insights");
  const f = useFormatter();
  const locale = useLocale();
  const { options, available } = analyticsMetrics(
    props.accounts,
    props.platform,
    data,
  );
  const selected = accountMetricSchema.safeParse(
    useSearchParams().get("metric"),
  ).data;
  const metric =
    selected && available.includes(selected) ? selected : available[0];
  const trendPanel =
    data && metric ? (
      <section className="flex min-h-0 min-w-0 flex-1 flex-col rounded-panel border border-solid border-border bg-panel p-5 print:break-inside-avoid [&_h2]:m-0 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-[1.55] [&_p]:[overflow-wrap:anywhere]">
        <Plot key={metric} data={data} metric={metric} scope={props.scope} />
      </section>
    ) : (
      <EmptyPanel
        kind="trend"
        disconnected={props.disconnected}
        loading={props.loading}
        error={props.error}
      />
    );
  const leadersPanel =
    data && metric ? (
      <Leaders {...props} data={data} metric={metric} />
    ) : (
      <EmptyPanel kind="leaders" loading={props.loading} error={props.error} />
    );
  return (
    <>
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-4">
        {options.map((key) => {
          const series = data ? seriesFor(data, key) : [];
          const hint = trendHint(series.map((row) => row.points));
          if (!data || !available.includes(key))
            return (
              <section
                key={key}
                className="flex min-h-[9rem] min-w-0 flex-col justify-between gap-1.5 rounded-panel border border-solid border-border bg-panel p-5 print:break-inside-avoid [&_p]:[overflow-wrap:anywhere]"
              >
                <p className="font-semibold m-0 text-sm">
                  {t(`metric.${key}`)}
                </p>
                {props.loading ? (
                  <Skeleton className="mt-2 h-[80px]" />
                ) : (
                  <>
                    <p className="m-0 text-2xl font-bold">—</p>
                    <p className="text-muted-foreground m-0 text-xs">
                      {props.error
                        ? t("unavailable")
                        : props.disconnected
                          ? i("connectFirst")
                          : hint && hint !== "noSamples"
                            ? i(hint)
                            : t("noData")}
                    </p>
                  </>
                )}
              </section>
            );

          return (
            <button
              type="button"
              className="flex min-h-[9rem] min-w-0 cursor-pointer flex-col justify-between rounded-panel border border-solid border-border bg-panel p-5 text-start text-foreground hover:bg-selected focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-pressed:border-focus aria-pressed:bg-[color-mix(in_srgb,var(--color-focus)_6%,var(--color-panel))] aria-pressed:shadow-[0_0_0_1px_var(--color-focus)] disabled:cursor-not-allowed disabled:opacity-50 print:break-inside-avoid [&_p]:[overflow-wrap:anywhere]"
              key={key}
              aria-pressed={metric === key}
              onClick={() => updateSearch({ metric: key })}
            >
              <div className="gap-[4px] flex min-w-0 items-center">
                <p className="font-semibold m-0 text-sm">
                  {t(`metric.${key}`)}
                </p>
                {metric === key && (
                  <IconCheck size={16} className="text-focus" aria-hidden />
                )}
              </div>
              {series.map((row) => {
                const summary = row.summary;
                const value = summary
                  ? summary.total
                  : row.points.at(-1)?.value;
                const delta =
                  summary?.source === "youtube_daily"
                    ? null
                    : data.deltas.find(
                        (d) => d.platform === row.platform && d.metric === key,
                      )?.value.value;
                const meta =
                  summary?.source === "youtube_daily" &&
                  summary.availableFrom &&
                  summary.availableTo
                    ? t("summaryYoutube", {
                        from: utcTick(summary.availableFrom),
                        to: utcTick(summary.availableTo),
                        days: summary.days,
                      })
                    : summary?.source === "tiktok_videos" &&
                        summary.videoCount != null
                      ? summary.lastSyncedAt
                        ? t("summaryTiktokUpdated", {
                            count: summary.videoCount,
                            time: utcTick(
                              utcDay(new Date(summary.lastSyncedAt)),
                            ),
                          })
                        : t("summaryTiktok", { count: summary.videoCount })
                      : null;
                return (
                  <div className="mt-[6px] min-w-0" key={row.platform}>
                    <div className="gap-[6px] flex min-w-0 items-center">
                      <PlatformMark platform={row.platform} />
                      <span
                        className="m-0 text-2xl font-bold tracking-[-0.02em]"
                        style={{ overflowWrap: "anywhere" }}
                        title={value == null ? undefined : f.number(value)}
                      >
                        {value == null
                          ? "—"
                          : formatMetric(value, locale, true)}
                      </span>
                      {summary?.source !== "youtube_daily" && (
                        <DeltaBadge value={delta} platform={row.platform} />
                      )}
                    </div>
                    {meta && (
                      <p className="m-0 mt-0.5 truncate text-[11px] text-muted-foreground">
                        {meta}
                      </p>
                    )}
                  </div>
                );
              })}
              <div className="pointer-events-none mt-auto w-full pt-1.5">
                {hint ? (
                  <span className="min-h-[32px] text-muted-foreground m-0 text-xs flex items-center">
                    {i(hint)}
                  </span>
                ) : (
                  <PlatformPreview
                    metric={key}
                    rows={rowsFor(data, key)}
                    platforms={series.map((row) => row.platform)}
                  />
                )}
              </div>
            </button>
          );
        })}
      </div>
      {props.accounts.length === 1 ? (
        trendPanel
      ) : (
        <div className="grid min-h-0 min-w-0 flex-1 gap-4 xl:grid-cols-[minmax(0,1fr)_480px]">
          {trendPanel}
          {leadersPanel}
        </div>
      )}
    </>
  );
}
function metricDomain(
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

function PlatformPreview({
  metric,
  rows,
  platforms,
}: {
  metric: Metric;
  rows: ReturnType<typeof rowsFor>;
  platforms: Platform[];
}) {
  const config: ChartConfig = Object.fromEntries(
    platforms.map((name) => [name, { color: colors[name] }]),
  );
  const yDomain = metricDomain(
    metric,
    rows.flatMap((row) =>
      platforms.flatMap((name) => {
        const val = row[name];
        return typeof val === "number" ? [val] : [];
      }),
    ),
  );
  const margin = { top: 5, bottom: 4, left: 4, right: 8 };
  return (
    <div aria-hidden>
      <ChartContainer config={config} className="h-[32px]">
        {platforms.length > 1 ? (
          <LineChart accessibilityLayer={false} data={rows} margin={margin}>
            <YAxis hide domain={yDomain} />
            {platforms.map((name) => {
              const style = platformSeries(name);
              return (
                <Line
                  key={name}
                  type="monotone"
                  dataKey={name}
                  stroke={style.color}
                  strokeDasharray={style.strokeDasharray}
                  strokeWidth={2}
                  connectNulls={false}
                  isAnimationActive={false}
                  dot={isolatedDots(
                    rows.map((row) => row[name] ?? null),
                    colors[name],
                  )}
                />
              );
            })}
          </LineChart>
        ) : (
          <AreaChart accessibilityLayer={false} data={rows} margin={margin}>
            <YAxis hide domain={yDomain} />
            {platforms.map((name) => {
              const style = platformSeries(name);
              return (
                <Area
                  key={name}
                  type="monotone"
                  dataKey={name}
                  stroke={style.color}
                  strokeDasharray={style.strokeDasharray}
                  strokeWidth={2}
                  fill={style.color}
                  fillOpacity={0.08}
                  connectNulls={false}
                  isAnimationActive={false}
                  dot={isolatedDots(
                    rows.map((row) => row[name] ?? null),
                    colors[name],
                  )}
                />
              );
            })}
          </AreaChart>
        )}
      </ChartContainer>
    </div>
  );
}

function rowsFor(data: Trend, metric: Metric) {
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
function Leaders({
  data,
  metric,
  names,
  accounts,
}: Props & { metric: Metric }) {
  const t = useTranslations("Analytics"),
    i = useTranslations("Insights"),
    f = useFormatter(),
    locale = useLocale();
  const [order, setOrder] = useState("value");
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const entries = (data.accountEnds ?? [])
    .flatMap((row) => {
      const a = byId.get(row.socialAccountId);
      const value =
        order === "value"
          ? row.summary
            ? row.summary.total
            : row.value.value
          : row.change.value;
      return a && row.metric === metric && value != null ? [{ a, value }] : [];
    })
    .sort((a, b) => b.value - a.value);
  const max = Math.max(1, ...entries.map((row) => Math.abs(row.value)));
  return (
    <section className="flex min-h-0 min-w-0 flex-col rounded-panel border border-solid border-border bg-panel p-5 print:break-inside-avoid [&_h2]:m-0 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-[1.55] [&_p]:[overflow-wrap:anywhere]">
      <div className="mb-3 justify-between flex min-w-0 flex-wrap items-center gap-4">
        <h2>{t("leaders")}</h2>
        <SegmentedGroup
          aria-label={t("leaders")}
          value={order}
          onValueChange={setOrder}
        >
          {[
            { value: "value", label: t("end") },
            { value: "delta", label: i("change") },
          ].map((item) => (
            <SegmentedItem key={item.value} value={item.value}>
              {item.label}
            </SegmentedItem>
          ))}
        </SegmentedGroup>
      </div>
      {!entries[0] && (
        <p className="text-muted-foreground m-0 text-xs">{i("noRanking")}</p>
      )}
      <div className="relative min-h-[230px] flex-1">
        <div className="scrollbar-none absolute inset-0 overflow-auto overscroll-contain p-[3px]">
          {entries.map(({ a, value }) => (
            <button
              type="button"
              className="grid w-full cursor-pointer grid-cols-[auto_auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[6px] border-0 bg-transparent px-1 py-2 text-left text-[0.8rem] text-foreground hover:bg-selected disabled:cursor-not-allowed disabled:opacity-50"
              key={a.id}
              onClick={() =>
                updateSearch({ socialAccountId: a.id, rankBy: null })
              }
            >
              <Avatar size={28} name={a.displayName} src={a.avatarUrl} />
              <PlatformMark platform={a.platform} />
              <div style={{ minWidth: 0 }}>
                <p
                  className="truncate m-0 text-xs"
                  title={
                    a.owner
                      ? `${names.get(a.id)} · ${a.owner.name} (${a.owner.email})`
                      : names.get(a.id)
                  }
                >
                  {names.get(a.id)}
                  {a.owner && (
                    <span className="text-muted-foreground">
                      {` · ${a.owner.name}`}
                    </span>
                  )}
                </p>
                {order === "value" && (
                  <div className="mt-[5px] h-1 rounded-[4px] bg-border">
                    <div
                      className="h-1 rounded-[4px]"
                      style={{
                        width: `${(Math.abs(value) / max) * 100}%`,
                        background: colors[a.platform],
                      }}
                    />
                  </div>
                )}
              </div>
              {order === "value" ? (
                <b className="tabular-nums" title={f.number(value)}>
                  {formatMetric(value, locale, true)}
                </b>
              ) : (
                <DeltaBadge value={value} platform={a.platform} />
              )}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
function Plot({
  data,
  scope,
  metric,
}: Pick<Props, "data" | "scope"> & { metric: Metric }) {
  const t = useTranslations("Analytics"),
    p = useTranslations("Overview.platform"),
    f = useFormatter(),
    locale = useLocale();
  const [hidden, setHidden] = useState<Platform[]>([]);
  const [compare, setCompare] = useState(false);
  const [mode, setMode] = useState("line");
  const rows = rowsFor(data, metric);
  const before = shiftDay(data.from, -rows.length);
  const prior = useWorkspaceQuery(
    compare
      ? `/api/overview/trends?${scope}&from=${before}&to=${data.from}&metrics=${metric}`
      : null,
    trendResultSchema,
  );
  const old = prior.data ? rowsFor(prior.data, metric) : [];
  const available = platformSchema.options.filter((k) =>
    rows.some((r) => r[k] != null),
  );
  const active = available.filter((k) => !hidden.includes(k));
  const title = t(`metric.${metric}`);
  const fmt = (n: number | null | undefined) => (n == null ? "—" : f.number(n));
  const chartRows = rows.map((r, index) => ({
    ...r,
    ...Object.fromEntries(
      available.map((k) => [`${k}Prev`, old[index]?.[k] ?? null]),
    ),
  }));
  const series = active.flatMap((k) => [
    { name: k, label: p(k), ...platformSeries(k) },
    ...(old.length
      ? [
          {
            name: `${k}Prev`,
            label: `${p(k)} · ${t("prev")}`,
            ...platformSeries(k, true),
            fillOpacity: 0.03,
          },
        ]
      : []),
  ]);
  const useLineChart = active.length > 1 || compare;
  const yDomain = metricDomain(
    metric,
    chartRows.flatMap((row) =>
      series.flatMap((item) => {
        const val = row[item.name as keyof typeof row];
        return typeof val === "number" ? [val] : [];
      }),
    ),
  );
  return (
    <>
      <div className="justify-between flex min-w-0 flex-wrap items-center gap-4">
        <div className="gap-[6px] flex min-w-0 flex-wrap items-center">
          <h2>{title}</h2>
          <AnalyticsTable
            title={title}
            columns={[
              t("day"),
              ...available.map((k) => p(k)),
              ...(old.length
                ? [t("prev"), ...available.map((k) => `${p(k)} · ${t("prev")}`)]
                : []),
            ]}
            rows={rows.map((row, index) => [
              row.label,
              ...available.map((k) => fmt(row[k])),
              ...(old.length
                ? [
                    old[index]?.label ?? "—",
                    ...available.map((k) => fmt(old[index]?.[k])),
                  ]
                : []),
            ])}
            note={t("viewsNote")}
          />
        </div>
        <SegmentedGroup
          aria-label={t("chart")}
          value={mode}
          onValueChange={setMode}
        >
          {["line", "bar"].map((value) => (
            <SegmentedItem key={value} value={value}>
              {t(value)}
            </SegmentedItem>
          ))}
        </SegmentedGroup>
      </div>
      <div className="my-3 gap-4 flex min-w-0 flex-wrap items-center">
        {available.map((k) => (
          <ToggleField
            key={k}
            checked={active.includes(k)}
            label={
              <div className="gap-[4px] flex min-w-0 flex-wrap items-center">
                <PlatformSeriesKey platform={k} />
                {p(k)}
              </div>
            }
            onCheckedChange={() =>
              setHidden(
                active.includes(k)
                  ? [...hidden, k]
                  : hidden.filter((h) => h !== k),
              )
            }
          />
        ))}
        <ToggleField
          label={t("prev")}
          checked={compare}
          onCheckedChange={() => setCompare(!compare)}
        />
      </div>
      {compare && (
        <>
          <InsightState {...prior} />
          <p className="text-muted-foreground m-0 text-xs">
            {t("prev")} · {before} – {shiftDay(data.from, -1)} UTC
            {prior.data &&
              active.map((k) => {
                const delta = closingChange(
                  rows.map((r) => r[k]),
                  old.map((r) => r[k]),
                );
                return (
                  <span key={k} className="inline-flex items-center gap-1.5">
                    {" "}
                    · {p(k)} {t("versus")}{" "}
                    <DeltaBadge value={delta} platform={k} kind="percent" />
                  </span>
                );
              })}
          </p>
        </>
      )}
      {!active.length ? (
        <p
          className="min-h-[250px] flex-1 text-center text-muted-foreground m-0 text-sm flex items-center justify-center"
          role="status"
        >
          {t(available.length ? "enable" : "incomplete")}
        </p>
      ) : (
        (() => {
          const chartConfig = Object.fromEntries(
            series.map((row) => [
              row.name,
              { label: row.label, color: row.color },
            ]),
          );
          const chartMargin = { top: 5, bottom: 4, left: 4, right: 20 };
          const showDot =
            old.length > 0 ||
            active.some((k) => hasIsolatedPoint(rows.map((r) => r[k] ?? null)));
          const tooltipLabel = (v: unknown) => {
            const index = rows.findIndex((row) => row.label === v);
            if (index < 0) return "";
            const previous = old[index]?.label;
            return previous
              ? `${String(v)} / ${previous} UTC`
              : `${String(v)} UTC`;
          };
          const axes = (
            <>
              <CartesianGrid vertical={false} stroke="var(--color-border)" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                fontSize={11}
                interval="preserveStartEnd"
                minTickGap={14}
                padding={{ left: 16, right: 16 }}
                tickFormatter={utcTick}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={48}
                fontSize={11}
                allowDecimals={false}
                domain={mode === "bar" ? [0, "auto"] : yDomain}
                tickCount={6}
                niceTicks="snap125"
                tickFormatter={(v: number) => formatMetric(v, locale, true)}
              />
            </>
          );
          const tooltip = (
            cursor:
              | { fill: string; stroke: string }
              | { stroke: string; strokeDasharray: string },
          ) => (
            <ChartTooltip
              isAnimationActive={false}
              filterNull={false}
              cursor={cursor}
              content={
                <ChartTooltipContent
                  labelFormatter={tooltipLabel}
                  formatter={fmt}
                />
              }
            />
          );
          const chartWrap = "relative mt-1 min-h-[230px] flex-1";
          if (mode === "bar") {
            return (
              <div className={chartWrap}>
                <ChartContainer
                  className="absolute inset-0"
                  config={chartConfig}
                >
                  <BarChart
                    accessibilityLayer
                    data={chartRows}
                    margin={chartMargin}
                  >
                    {axes}
                    {tooltip({
                      fill: "var(--color-muted)",
                      stroke: "var(--color-hover)",
                    })}
                    {series.map((row) => (
                      <Bar
                        key={row.name}
                        dataKey={row.name}
                        name={row.label}
                        fill={
                          row.name.endsWith("Prev")
                            ? `color-mix(in srgb,${row.color} 45%,transparent)`
                            : row.color
                        }
                        isAnimationActive={false}
                      />
                    ))}
                  </BarChart>
                </ChartContainer>
              </div>
            );
          }
          if (useLineChart) {
            return (
              <div className={chartWrap}>
                <ChartContainer
                  className="absolute inset-0"
                  config={chartConfig}
                >
                  <LineChart
                    accessibilityLayer
                    data={chartRows}
                    margin={chartMargin}
                  >
                    {axes}
                    {tooltip({
                      stroke: "var(--color-hover)",
                      strokeDasharray: "3 3",
                    })}
                    {series.map((row) => (
                      <Line
                        key={row.name}
                        type="monotone"
                        dataKey={row.name}
                        name={row.label}
                        stroke={row.color}
                        strokeDasharray={row.strokeDasharray}
                        strokeWidth={2}
                        strokeOpacity={row.name.endsWith("Prev") ? 0.5 : 1}
                        connectNulls={false}
                        isAnimationActive={false}
                        dot={showDot ? { r: 2 } : false}
                      />
                    ))}
                  </LineChart>
                </ChartContainer>
              </div>
            );
          }
          return (
            <div className={chartWrap}>
              <ChartContainer className="absolute inset-0" config={chartConfig}>
                <AreaChart
                  accessibilityLayer
                  data={chartRows}
                  margin={chartMargin}
                >
                  {axes}
                  {tooltip({
                    fill: "var(--color-muted)",
                    stroke: "var(--color-hover)",
                  })}
                  {series.map((row) => (
                    <Area
                      key={row.name}
                      type="monotone"
                      dataKey={row.name}
                      name={row.label}
                      stroke={row.color}
                      strokeDasharray={row.strokeDasharray}
                      strokeWidth={2}
                      fill={row.color}
                      fillOpacity={
                        "fillOpacity" in row ? row.fillOpacity : 0.12
                      }
                      connectNulls={false}
                      isAnimationActive={false}
                      dot={showDot ? { r: 2 } : false}
                    />
                  ))}
                </AreaChart>
              </ChartContainer>
            </div>
          );
        })()
      )}
    </>
  );
}
