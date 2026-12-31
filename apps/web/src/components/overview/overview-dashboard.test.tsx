// @vitest-environment happy-dom
import { emptyOverviewData, type OverviewData } from "@tikhub/shared";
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
  "Overview.ticker.regionLabel": "总播放量逐分钟涨跌大屏",
  "Overview.ticker.currentNew": "当前分钟新增",
  "Overview.ticker.changeFromPrevious": "较上一分钟",
  "Overview.ticker.totalNewDay": "当日累计新增",
  "Overview.ticker.updatedAt": "最后更新 {time}",
  "Overview.ticker.nextUpdate": "下次更新 {time}",
  "Overview.ticker.timezone": "时区 {zone}",
  "Overview.ticker.noUpdate": "尚未更新",
  "Overview.ticker.updateFailed": "更新失败 · 重试中",
  "Overview.ticker.platforms": "平台拆分小计",
  "Overview.ticker.platformNewDay": "当日新增 {value}",
  "Overview.ticker.marqueeLabel": "整点摘要滚动条",
  "Overview.ticker.marqueeTotal": "合计 {value}",
  "Overview.ticker.marqueeSplit": "TikTok {tiktok} · YouTube {youtube}",
  "Overview.ticker.priceTitle": "分时走势 · 逐分钟涨跌（较上一分钟）",
  "Overview.ticker.volumeTitle": "逐分钟新增播放量",
  "Overview.ticker.estimateLabel": "分钟数值为估算，整点边界为真实值",
  "Overview.ticker.legendUp": "较上一分钟上涨",
  "Overview.ticker.legendDown": "较上一分钟下跌",
  "Overview.ticker.legendZero": "0% 基准",
  "Overview.ticker.chartLabel": "当日总播放量逐分钟涨跌图表",
  "Overview.ticker.tooltipTitle": "{time}（{zone}）",
  "Overview.ticker.tooltipTotal": "累计总播放量",
  "Overview.ticker.tooltipNew": "较上一分钟新增",
  "Overview.ticker.tooltipChange": "较上一分钟涨跌",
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
  useClientTimeZone: () => "Asia/Shanghai",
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
  TickerChart: ({
    day,
    minutes,
    zone,
  }: {
    day: OverviewData["day"];
    minutes: OverviewData["minutes"];
    zone: string;
  }) => (
    <div
      data-testid="ticker-chart"
      data-day={day.date}
      data-minutes={minutes.length}
      data-zone={zone}
    />
  ),
}));

function fixture(): OverviewData {
  const base = emptyOverviewData(
    new Date("2026-12-30T06:35:00.000Z"),
    "Asia/Shanghai",
  );
  base.minutes[840] = {
    time: base.minutes[840].time,
    views: 1_284_930,
    newViews: 1_500,
    changePercent: 0.12,
  };
  base.hours = [
    {
      hour: "2026-12-30T05:00:00.000Z",
      views: 1_200_000,
      newViews: 10_000,
      change: { value: 100, percent: 1 },
      platforms: {
        tiktok: { views: 700_000, newViews: 6_500 },
        youtube: { views: 300_000, newViews: 3_500 },
      },
    },
    {
      hour: "2026-12-30T06:00:00.000Z",
      views: 1_284_930,
      newViews: 19_300,
      change: { value: 1_500, percent: 8.4 },
      platforms: {
        tiktok: { views: 842_100, newViews: 12_600 },
        youtube: { views: 442_830, newViews: 6_700 },
      },
    },
  ];
  base.summary = {
    views: 1_284_930,
    newViews: 19_300,
    changePercent: 8.4,
    totalNewViews: 224_600,
    updatedAt: "2026-12-30T06:00:05.000Z",
    currentHourPending: false,
  };
  base.platforms = {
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
  };
  return base;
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
    const chart = container.querySelector('[data-testid="ticker-chart"]');
    expect(chart).not.toBeNull();
    expect(chart?.getAttribute("data-minutes")).toBe("1441");
    expect(container.textContent).not.toContain("暂无");
    expect(container.textContent).not.toContain("连接");
    expect(container.textContent).not.toContain("更新失败");
    expect(container.textContent).not.toContain("切换");
    expect(container.querySelectorAll("button")).toHaveLength(0);

    state.error = "NETWORK";
    await render();
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("—");
    expect(container.textContent).toContain("更新失败 · 重试中");

    state.data = emptyOverviewData(
      new Date("2026-12-30T06:35:00.000Z"),
      "Asia/Shanghai",
    );
    state.error = null;
    await render();
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("—");
    expect(
      container.querySelector('[data-testid="ticker-chart"]'),
    ).not.toBeNull();
    expect(container.textContent).not.toContain("进行中");
    expect(container.textContent).not.toContain("24 小时");
    expect(container.textContent).not.toContain("每小时");
  });

  it("renders real latest-hour summary values, platform subtotals and refresh state", async () => {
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
    expect(container.textContent).toContain("当前分钟新增");
    expect(container.textContent).toContain("较上一分钟");
    expect(container.textContent).toContain("当日累计新增");
    expect(container.textContent).toContain("当日新增 +146,000");
    expect(container.textContent).toContain("当日新增 +78,600");
    expect(container.textContent).toContain("最后更新 14:00:05");
    expect(container.textContent).toContain("下次更新 15:00");
    expect(container.textContent).toContain("时区 Asia/Shanghai");
    expect(container.textContent).toContain("TikTok");
    expect(container.textContent).toContain("YouTube");
    expect(container.textContent).toContain("合计 +19,300");
    expect(container.textContent).not.toContain("进行中");
    expect(container.textContent).not.toContain("24 小时");
    expect(container.textContent).not.toContain("每小时");
    expect(container.textContent).not.toContain("已授权且启用的平台");
    const chart = container.querySelector('[data-testid="ticker-chart"]');
    expect(chart?.getAttribute("data-day")).toBe("2026-12-30");
    expect(chart?.getAttribute("data-zone")).toBe("Asia/Shanghai");
    expect(chart?.getAttribute("data-minutes")).toBe("1441");

    state.error = "INTERNAL_ERROR";
    await render();
    expect(container.textContent).toContain("更新失败 · 重试中");
    expect(
      container.querySelector('[data-testid="total-views"]')?.textContent,
    ).toBe("1,284,930");
  });
});
