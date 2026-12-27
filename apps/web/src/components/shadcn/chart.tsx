"use client";

import * as React from "react";
import * as RechartsPrimitive from "recharts";
import { cn } from "@/lib/cn";

export type ChartConfig = {
  [k in string]: {
    label?: React.ReactNode;
    icon?: React.ComponentType;
    color?: string;
  };
};

type ChartContextProps = {
  config: ChartConfig;
};

const ChartContext = React.createContext<ChartContextProps | null>(null);

function useChart() {
  const context = React.useContext(ChartContext);
  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }
  return context;
}

function chartColorVars(config: ChartConfig): React.CSSProperties {
  const vars: Record<string, string> = {};
  for (const [key, item] of Object.entries(config)) {
    if (item.color) {
      vars[`--color-${key}`] = item.color;
    }
  }
  return vars as React.CSSProperties;
}

export function ChartContainer({
  id,
  className,
  children,
  config,
  style,
  ...props
}: React.ComponentProps<"div"> & {
  config: ChartConfig;
  children: React.ComponentProps<
    typeof RechartsPrimitive.ResponsiveContainer
  >["children"];
}) {
  const uniqueId = React.useId();
  const chartId = `chart-${id || uniqueId.replace(/:/g, "")}`;

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        data-chart={chartId}
        style={{ ...chartColorVars(config), ...style }}
        className={cn(
          "flex w-full min-w-0 justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line]:stroke-border [&_.recharts-layer]:outline-none [&_.recharts-surface]:outline-none",
          className,
        )}
        {...props}
      >
        <RechartsPrimitive.ResponsiveContainer
          width="100%"
          height="100%"
          minWidth={0}
        >
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

export const ChartTooltip = RechartsPrimitive.Tooltip;

type TooltipEntry = {
  name?: string | number;
  dataKey?: string | number;
  value?: number | string | Array<number | string> | null;
  color?: string;
  payload?: Record<string, unknown> & { fill?: string };
};

export function ChartTooltipContent({
  active,
  payload,
  className,
  indicator = "dot",
  hideLabel = false,
  hideIndicator = false,
  label,
  labelFormatter,
  formatter,
  color,
  nameKey,
  labelKey,
}: {
  active?: boolean;
  payload?: ReadonlyArray<TooltipEntry>;
  className?: string;
  indicator?: "line" | "dot" | "dashed";
  hideLabel?: boolean;
  hideIndicator?: boolean;
  label?: React.ReactNode;
  labelFormatter?: (
    value: React.ReactNode,
    payload: ReadonlyArray<TooltipEntry>,
  ) => React.ReactNode;
  formatter?: (value: number) => React.ReactNode;
  color?: string;
  nameKey?: string;
  labelKey?: string;
}) {
  const { config } = useChart();

  if (!active || !payload?.length) {
    return null;
  }

  const first = payload[0];
  const rawLabelKey = `${labelKey || first?.dataKey || first?.name || "value"}`;
  const itemConfig = getPayloadConfigFromPayload(config, first, rawLabelKey);
  const labelValue =
    !labelKey && typeof label === "string"
      ? config[label]?.label || label
      : itemConfig?.label;

  const renderedLabel = labelFormatter
    ? labelFormatter(labelValue ?? label, payload)
    : labelValue;

  return (
    <div
      className={cn(
        "grid min-w-[8rem] items-start gap-1.5 rounded-control border border-solid border-border bg-panel px-2.5 py-1.5 text-xs text-foreground shadow-sm",
        className,
      )}
    >
      {!hideLabel && renderedLabel != null && renderedLabel !== "" && (
        <div className="font-medium text-foreground">{renderedLabel}</div>
      )}
      <div className="grid gap-1">
        {payload.map((item) => {
          const key = `${nameKey || item.dataKey || item.name || "value"}`;
          const entryConfig = getPayloadConfigFromPayload(config, item, key);
          const indicatorColor = color || item.payload?.fill || item.color;
          const displayValue =
            typeof item.value === "number"
              ? formatter
                ? formatter(item.value)
                : item.value.toLocaleString()
              : "—";

          return (
            <div
              key={`${key}-${String(item.name ?? "")}`}
              className={cn(
                "flex w-full items-center justify-between gap-4 leading-none",
              )}
            >
              <div className="flex items-center gap-1.5">
                {!hideIndicator && (
                  <span
                    className={cn("shrink-0 rounded-[2px]", {
                      "h-2.5 w-2.5": indicator === "dot",
                      "h-2.5 w-1": indicator === "line",
                      "h-0 w-2.5 border border-dashed bg-transparent":
                        indicator === "dashed",
                    })}
                    style={
                      indicator === "dashed"
                        ? { borderColor: indicatorColor }
                        : { backgroundColor: indicatorColor }
                    }
                    aria-hidden="true"
                  />
                )}
                <span className="text-muted-foreground">
                  {entryConfig?.label || item.name}
                </span>
              </div>
              <span className="font-medium tabular-nums text-foreground">
                {displayValue}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function getPayloadConfigFromPayload(
  config: ChartConfig,
  payload: unknown,
  key: string,
) {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }
  const record = payload as Record<string, unknown>;
  const nested =
    typeof record.payload === "object" && record.payload !== null
      ? (record.payload as Record<string, unknown>)
      : undefined;

  let configLabelKey = key;
  if (typeof record[key] === "string") {
    configLabelKey = record[key];
  } else if (nested && typeof nested[key] === "string") {
    configLabelKey = nested[key];
  }

  return config[configLabelKey] ?? config[key];
}
