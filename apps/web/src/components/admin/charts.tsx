"use client";
import type { ComponentProps } from "react";
import { Area, AreaChart } from "recharts";
import { ChartContainer } from "@/components/shadcn/chart";

export function Sparkline({
  data,
  h,
  w,
  color,
  title,
  curveType = "monotone",
  areaProps,
  connectNulls = false,
  fillOpacity = 0.15,
  role,
  "aria-label": ariaLabel,
}: {
  data: (number | null)[];
  h: number;
  w?: string | number;
  color: string;
  title?: string;
  role?: string;
  "aria-label"?: string;
  curveType?: "linear" | "monotone";
  areaProps?: Omit<ComponentProps<typeof Area>, "dataKey" | "ref">;
  connectNulls?: boolean;
  fillOpacity?: number;
}) {
  return (
    <div style={{ width: w, minWidth: 0 }} title={title}>
      <ChartContainer
        config={{ value: { color } }}
        style={{ height: h }}
        role={role}
        aria-label={ariaLabel}
      >
        <AreaChart
          accessibilityLayer={false}
          data={data.map((value, index) => ({ value, index }))}
          margin={{ top: 5, bottom: 4, left: 4, right: 8 }}
        >
          <Area
            type={curveType}
            dataKey="value"
            stroke={color}
            strokeWidth={2}
            fill={color}
            fillOpacity={fillOpacity}
            dot={false}
            connectNulls={connectNulls}
            isAnimationActive={false}
            {...areaProps}
          />
        </AreaChart>
      </ChartContainer>
    </div>
  );
}
