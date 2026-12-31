// @vitest-environment happy-dom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublishActivity } from "./publish-activity";

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Analytics.activity": "发布时段",
    "Analytics.unavailable": "暂时无法读取数据",
    "Analytics.activityDetail": "{count} / {total}",
    "Analytics.weekdays.0": "周日",
    "Analytics.weekdays.1": "周一",
    "Analytics.weekdays.2": "周二",
    "Analytics.weekdays.3": "周三",
    "Analytics.weekdays.4": "周四",
    "Analytics.weekdays.5": "周五",
    "Analytics.weekdays.6": "周六",
  };
  return {
    useTranslations: (namespace: string) => {
      const t = (key: string, values?: Record<string, unknown>) => {
        let text = messages[`${namespace}.${key}`] ?? `${namespace}.${key}`;
        for (const [name, value] of Object.entries(values ?? {}))
          text = text.replace(`{${name}}`, String(value));
        return text;
      };
      return Object.assign(t, {
        has: (key: string) => `${namespace}.${key}` in messages,
      });
    },
    useFormatter: () => ({ number: (value: number) => String(value) }),
  };
});

vi.mock("recharts", () => ({
  AreaChart: ({ children }: { children?: ReactNode }) => (
    <div data-testid="area-chart">{children}</div>
  ),
  Area: () => null,
  YAxis: () => null,
}));

vi.mock("@/components/shadcn/chart", () => ({
  ChartContainer: ({ children }: { children?: ReactNode }) => (
    <div data-testid="chart-container">{children}</div>
  ),
  ChartTooltip: () => null,
  ChartTooltipContent: () => null,
}));

vi.mock("./analytics-table", () => ({ AnalyticsTable: () => null }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function render(pending: boolean) {
  await act(async () => {
    root.render(<PublishActivity error={false} pending={pending} />);
  });
}

describe("PublishActivity pending state", () => {
  it("does not render a zero-filled heatmap while the request is pending", async () => {
    await render(true);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(
      container.querySelectorAll('[data-testid="chart-container"]'),
    ).toHaveLength(0);
    expect(container.textContent).not.toContain("暂时无法读取数据");
  });

  it("renders the empty chart once the request resolves without activity", async () => {
    await render(false);
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(
      container.querySelectorAll('[data-testid="chart-container"]'),
    ).toHaveLength(7);
  });
});
