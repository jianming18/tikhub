"use client";

import type { ReactNode } from "react";
import { CartesianGrid, XAxis, YAxis, type YAxisProps } from "recharts";
import { ChartTooltip, ChartTooltipContent } from "@/components/shadcn/chart";
import { formatMetric, utcTick } from "@/lib/overview-format";
import { isIsolatedPoint } from "./analytics-series";

// Recharts discovers axes and tooltips by inspecting the chart's children and
// flattens fragments, so these helpers return elements to call inside the
// chart instead of wrapper components.

export const lineTooltipCursor = {
  stroke: "var(--color-hover)",
  strokeDasharray: "3 3",
};

export type ChartTooltipCursor =
  | { fill: string; stroke: string }
  | { stroke: string; strokeDasharray: string };

export function isolatedDots(values: (number | null)[], color: string) {
  return ({ index, cx, cy }: { index: number; cx?: number; cy?: number }) =>
    isIsolatedPoint(values, index) ? (
      <circle cx={cx} cy={cy} r={2} fill={color} />
    ) : null;
}

export function chartGrid() {
  return <CartesianGrid vertical={false} stroke="var(--color-border)" />;
}

export function chartXAxis({
  dataKey,
  tickFormatter = utcTick,
  minTickGap = 14,
}: {
  dataKey: string;
  tickFormatter?: (value: string) => string;
  minTickGap?: number;
}) {
  return (
    <XAxis
      dataKey={dataKey}
      tickLine={false}
      axisLine={false}
      interval="preserveStartEnd"
      padding={{ left: 16, right: 16 }}
      fontSize={11}
      minTickGap={minTickGap}
      tickFormatter={tickFormatter}
    />
  );
}

export function chartYAxis({
  locale,
  width = 48,
  domain,
  tickCount,
  niceTicks,
}: {
  locale: string;
  width?: number;
  domain?: YAxisProps["domain"];
  tickCount?: number;
  niceTicks?: YAxisProps["niceTicks"];
}) {
  return (
    <YAxis
      tickLine={false}
      axisLine={false}
      width={width}
      fontSize={11}
      allowDecimals={false}
      domain={domain}
      tickCount={tickCount}
      niceTicks={niceTicks}
      tickFormatter={(v: number) => formatMetric(v, locale, true)}
    />
  );
}

export function chartTooltip({
  cursor,
  labelFormatter,
  formatter,
}: {
  cursor: ChartTooltipCursor;
  labelFormatter: (value: ReactNode) => ReactNode;
  formatter: (value: number) => ReactNode;
}) {
  return (
    <ChartTooltip
      isAnimationActive={false}
      filterNull={false}
      cursor={cursor}
      content={
        <ChartTooltipContent
          labelFormatter={labelFormatter}
          formatter={formatter}
        />
      }
    />
  );
}
