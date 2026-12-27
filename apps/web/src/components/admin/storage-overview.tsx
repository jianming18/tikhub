"use client";

import {
  type AdminStorageNode,
  insightWindow,
  r2Allocation,
  storageMetricsResultSchema,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/shadcn/chart";
import { formatMetric, formatR2Bytes, utcTick } from "@/lib/overview-format";
import type { useWorkspaceQuery } from "@/lib/workspace-api";
import { AdminStats } from "./admin-stats";
import {
  ChartRefresh,
  Plot,
  useChartQuery,
  useChartSnapshot,
} from "./chart-state";
import { storageDays } from "./metric-days";

type NodeQuery = Omit<ReturnType<typeof useWorkspaceQuery>, "data"> & {
  data: AdminStorageNode[] | undefined;
};

const active = storageNodeStatusSchema.enum.active;
export function StorageOverview({
  nodeQuery: nodeResponse,
  revision,
}: {
  nodeQuery: NodeQuery;
  revision: number;
}) {
  const nodeQuery = useChartSnapshot("/api/admin/storage-nodes", nodeResponse);
  const nodes = nodeQuery.data;
  const t = useTranslations("Admin.Storage");
  const locale = useLocale();
  const range = insightWindow({}, 30, true);
  const query = useChartQuery(
    `/api/admin/ops/metrics/storage?${new URLSearchParams(range)}`,
    storageMetricsResultSchema,
    revision,
  );
  const data = query.data;
  const uploads = data?.uploadsToday;
  const available = nodes?.map((n) => r2Allocation(n).available) ?? [];
  const blocked =
    nodes?.filter(
      (node) =>
        node.status === active &&
        !node.writeAvailable &&
        Boolean(node.pauseReason),
    ).length ?? 0;
  const measured =
    nodes?.filter((n) => n.objectBytes !== null && n.fresh) ?? [];
  const monitored = nodes?.filter(
    (n) => n.status !== storageNodeStatusSchema.enum.disabled,
  );
  const last = monitored
    ?.map((n) => n.lastSuccessAt)
    .filter((t): t is string => !!t)
    .sort();
  const showStats =
    nodes?.length !== 0 || Boolean(uploads && uploads.videos > 0);
  return (
    <>
      <section
        aria-label={t("trend")}
        className="min-w-0 overflow-hidden rounded-panel border border-solid border-border bg-panel"
      >
        {showStats && (
          <AdminStats borderless>
            <article>
              <div>{t("available")}</div>
              <strong>
                {nodes?.length
                  ? formatR2Bytes(
                      available.reduce((a, b) => a + b, 0),
                      locale,
                      true,
                    )
                  : "—"}
              </strong>
              <small>
                {t("largest", {
                  size: nodes?.length
                    ? formatR2Bytes(Math.max(0, ...available), locale, true)
                    : "—",
                })}
              </small>
            </article>
            <article>
              <div>{t("uploads")}</div>
              <strong
                title={
                  uploads ? formatMetric(uploads.videos, locale) : undefined
                }
              >
                {uploads ? formatMetric(uploads.videos, locale, true) : "—"}
              </strong>
              {data && (
                <small>
                  {uploads
                    ? t(uploads.partial ? "partialUploads" : "uploadBytes", {
                        bytes: formatR2Bytes(uploads.bytes, locale),
                      })
                    : t("missing")}
                </small>
              )}
            </article>
            <article>
              <div>{t("writable")}</div>
              <strong>
                {nodes
                  ? nodes.length
                    ? `${available.filter(Boolean).length} / ${nodes.length}`
                    : "0"
                  : "—"}
              </strong>
              <small>
                {monitored?.length && last
                  ? last.length === monitored.length
                    ? t(monitored.length === 1 ? "lastSuccess" : "oldest", {
                        time: last[0].replace("T", " ").slice(0, 16),
                      })
                    : t("unsynced", { count: monitored.length - last.length })
                  : null}
              </small>
            </article>
            <article>
              <div>{t("cloudTotal")}</div>
              <strong>
                {measured.length
                  ? formatR2Bytes(
                      measured.reduce(
                        (sum, n) => sum + (n.objectBytes ?? 0),
                        0,
                      ),
                      locale,
                    )
                  : "—"}
              </strong>
              <small>
                {t("coverage", {
                  covered: measured.length,
                  total: nodes?.length ?? "—",
                })}
              </small>
            </article>
          </AdminStats>
        )}
        <StorageChart
          nodeQuery={nodeQuery}
          query={query}
          range={range}
          withTopBorder={showStats}
        />
      </section>
      {blocked > 0 && (
        <div className="m-0 text-sm" role="status">
          {t("health", { count: blocked })}
        </div>
      )}
    </>
  );
}

function StorageChart({
  nodeQuery,
  query,
  range,
  withTopBorder,
}: {
  nodeQuery: NodeQuery;
  query: ReturnType<
    typeof useWorkspaceQuery<typeof storageMetricsResultSchema>
  >;
  range: ReturnType<typeof insightWindow>;
  withTopBorder: boolean;
}) {
  const data = query.data;
  const nodes = nodeQuery.data;
  const t = useTranslations("Admin.Storage");
  const locale = useLocale();
  const bytes = (value: number) => formatR2Bytes(value, locale);
  const trend = storageDays(range, nodes ?? [], data?.daily ?? []);
  const hasData = trend.some((row) => row.used !== null);
  return (
    <div
      className={`min-w-0 p-[var(--panel-padding)] [overflow-wrap:anywhere]${withTopBorder ? " border-t border-solid border-border" : ""}`}
    >
      <div className="flex min-h-8 flex-wrap items-baseline justify-between gap-2">
        <h3 className="m-0 text-lg">{t("trend")}</h3>
        <span className="text-xs text-muted-foreground">{t("daily")}</span>
      </div>
      <ChartRefresh query={query} />
      <div className="mt-3 [&_[data-admin-area]]:overflow-x-clip">
        <Plot
          query={nodes || (!query.data && query.error) ? query : nodeQuery}
          height={220}
        >
          {hasData ? (
            <ChartContainer
              data-admin-area=""
              className="h-[220px]"
              config={{
                used: {
                  label: t("columns.used"),
                  color: "var(--color-chart-1)",
                },
              }}
            >
              <AreaChart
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
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                  padding={{ left: 16, right: 16 }}
                  tickFormatter={utcTick}
                  minTickGap={18}
                  fontSize={12}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={64}
                  tick={{ fontSize: 11 }}
                  tickFormatter={bytes}
                />
                <ChartTooltip
                  isAnimationActive={false}
                  cursor={{
                    fill: "var(--color-muted)",
                    stroke: "var(--color-hover)",
                  }}
                  content={<ChartTooltipContent formatter={bytes} />}
                />
                <Area
                  type="linear"
                  dataKey="used"
                  name={t("columns.used")}
                  stroke="var(--color-chart-1)"
                  strokeWidth={2}
                  fill="var(--color-chart-1)"
                  fillOpacity={0.15}
                  connectNulls={false}
                  isAnimationActive={false}
                  dot={
                    trend.some(
                      (r, i) =>
                        r.used !== null &&
                        trend[i - 1]?.used == null &&
                        trend[i + 1]?.used == null,
                    )
                      ? { r: 2 }
                      : false
                  }
                />
              </AreaChart>
            </ChartContainer>
          ) : (
            <div className="flex min-h-[220px] items-center justify-center rounded-control border border-dashed border-border text-sm text-muted-foreground">
              {t(nodes?.length === 0 ? "noNodes" : "noSamples")}
            </div>
          )}
        </Plot>
      </div>
    </div>
  );
}
