// @vitest-environment happy-dom
import type { OverviewData } from "@tikhub/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceError } from "@/lib/workspace-api";
import { OverviewDashboard } from "./overview-dashboard";

const state = vi.hoisted(() => ({
  userId: "user-1" as string | null,
  data: null as OverviewData | null,
  error: null as WorkspaceError | null,
  nextAt: null as number | null,
}));

const messages: Record<string, string> = {
  "Overview.ticker.title": "总览",
  "Overview.ticker.regionLabel": "总播放量 24 小时涨跌大屏",
  "Overview.ticker.currentNew": "当前小时新增",
  "Overview.ticker.changeFromPrevious": "较上一小时",
  "Overview.ticker.totalNew24h": "24 小时累计新增",
  "Overview.ticker.updatedAt": "最后更新 {time}",
  "Overview.ticker.nextUpdate": "下次更新 {time}",
  "Overview.ticker.timezone": "时区 {zone}",
  "Overview.ticker.noUpdate": "尚未更新",
  "Overview.ticker.updateFailed": "更新失败 · 重试中",
  "Overview.ticker.platforms": "平台拆分小计",
  "Overview.ticker.platformNew24h": "24h 新增 {value}",
  "Overview.ticker.marqueeLabel": "逐小时摘要滚动条",
  "Overview.ticker.marqueeTotal": "合计 {value}",
  "Overview.ticker.marqueeSplit": "TikTok {tiktok} · YouTube {youtube}",
  "Overview.ticker.priceTitle": "分时走势 · 每小时涨跌（较上一小时）",
  "Overview.ticker.volumeTitle": "每小时新增播放量",
  "Overview.ticker.legendUp": "较上一小时上涨",
  "Overview.ticker.legendDown": "较上一小时下跌",
  "Overview.ticker.legendZero": "0% 基准",
  "Overview.ticker.legendCurrent": "当前小时进行中",
  "Overview.ticker.currentHour": "进行中",
  "Overview.ticker.chartLabel": "最近 24 小时总播放量涨跌图表",
  "Overview.platform.tiktok": "TikTok",
  "Overview.platform.youtube": "YouTube",
};

vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => {
    const t = (key: string, values?: Record<string, unknown>) => {
      let text = messages[`${namespace}.${key}`] ?? `${namespace}.${key}`;
      for (const [name, value] of Object.entries(values ?? {}))
        text = text.replace(`{${name}}`, String(value));
      return text;
    };
    return t;
  },
  useFormatter: () => ({
    number: (value: number, format?: string) =>
      format === "percent"
        ? new Intl.NumberFormat("zh", {
            style: "percent",
            maximumFractionDigits: 1,
          }).format(value)
        : new Intl.NumberFormat("zh").format(value),
  }),
  useLocale: () => "zh",
}));

vi.mock("@/lib/dev-session", () => ({
  useDevSession: () => ({ userId: state.userId }),
}));
vi.mock("@/lib/display-preferences", () => ({
  useDisplayDates: () => ({ zone: "Asia/Shanghai" }),
}));
vi.mock("@/lib/workspace-hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace-hooks")>()),
  useMediaQueryState: () => true,
}));
vi.mock("./use-ticker-data", () => ({
  useTickerData: () => ({
    data: state.data,
    error: state.error,
    nextAt: state.nextAt,
    loading: !state.data,
  }),
}));
vi.mock("./ticker-chart", () => ({
  TickerChart: () => <div data-testid="ticker-chart" />,
}));

function fixture(): OverviewData {
  const hours = Array.from({ length: 24 }, (_, index) => {
    const current = index === 23;
    return {
      hour: new Date(
        Date.parse("2026-12-29T07:00:00.000Z") + index * 3_600_000,
      ).toISOString(),
      current,
      views: current ? 1_284_930 : 1_000_000 + index * 10_000,
      newViews: current ? 19_300 : 10_000 + index * 100,
      change: current
        ? { value: 1_500, percent: 8.4 }
        : { value: 100, percent: 1 },
      platforms: {
        tiktok: {
          views: current ? 842_100 : 700_000,
          newViews: current ? 12_600 : 6_500,
        },
        youtube: {
          views: current ? 442_830 : 300_000,
          newViews: current ? 6_700 : 3_500,
        },
      },
    };
  });
  return {
    hours,
    summary: {
      views: 1_284_930,
      newViews: 19_300,
      change: { value: 1_500, percent: 8.4 },
      totalNewViews: 224_600,
      updatedAt: "2026-12-30T06:00:05.000Z",
      currentHourPending: false,
    },
    platforms: {
      tiktok: {
        views: 842_100,
        newViews: 12_600,
        change: { value: 900, percent: 7.7 },
        totalNewViews: 146_000,
      },
      youtube: {
        views: 442_830,
        newViews: 6_700,
        change: { value: 600, percent: 9.8 },
        totalNewViews: 78_600,
      },
    },
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  state.userId = "user-1";
  state.data = null;
  state.error = null;
  state.nextAt = null;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function render() {
  await act(async () => root.render(<OverviewDashboard />));
}

describe("OverviewDashboard", () => {
  it("renders the dashboard as empty data while loading, failed, or without usable data", async () => {
    await render();
    expect(
      container.querySelector('[data-testid="overview-skeleton"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("—");
    expect(
      container.querySelector('[data-testid="ticker-chart"]'),
    ).not.toBeNull();
    expect(container.textContent).not.toContain("暂无");
    expect(container.textContent).not.toContain("连接");
    expect(container.textContent).not.toContain("更新失败");

    state.error = "NETWORK";
    await render();
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("—");
    expect(container.textContent).toContain("更新失败 · 重试中");

    const empty = fixture();
    empty.summary.views = null;
    for (const hour of empty.hours) hour.views = null;
    state.data = empty;
    state.error = null;
    await render();
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("—");
    expect(
      container.querySelector('[data-testid="ticker-chart"]'),
    ).not.toBeNull();
  });

  it("renders the ticker dashboard with real values, platform subtotals and refresh state", async () => {
    state.data = fixture();
    state.nextAt = Date.parse("2026-12-30T07:00:00.000Z");
    await render();
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("1,284,930");
    expect(
      container.querySelector('[data-testid="platform-tiktok-views"]')
        ?.textContent,
    ).toBe("842,100");
    expect(
      container.querySelector('[data-testid="platform-youtube-views"]')
        ?.textContent,
    ).toBe("442,830");
    expect(container.textContent).toContain("当前小时新增");
    expect(container.textContent).toContain("较上一小时");
    expect(container.textContent).toContain("24 小时累计新增");
    expect(container.textContent).toContain("最后更新 14:00:05");
    expect(container.textContent).toContain("下次更新 15:00");
    expect(container.textContent).toContain("时区 Asia/Shanghai");
    expect(container.textContent).toContain("TikTok");
    expect(container.textContent).toContain("YouTube");
    expect(container.textContent).toContain("合计 +19,300");
    expect(
      container.querySelector('[data-testid="ticker-chart"]'),
    ).not.toBeNull();
    expect(container.textContent).not.toContain("已授权且启用的平台");

    state.error = "INTERNAL_ERROR";
    await render();
    expect(container.textContent).toContain("更新失败 · 重试中");
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("1,284,930");
  });
});
