// @vitest-environment happy-dom
import { emptyOverviewData } from "@tikhub/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TickerChart } from "./ticker-chart";
import { chartColors, chartTime } from "./ticker-chart-data";

const mock = vi.hoisted(() => ({
  charts: [] as Array<{
    options: Record<string, unknown>;
    handlers: Array<(param: unknown) => void>;
    series: Array<{ type: string; data: unknown[]; options: unknown }>;
    removed: boolean;
  }>,
}));

vi.mock("lightweight-charts", () => ({
  CrosshairMode: { Normal: 0 },
  LineStyle: { Dashed: 1 },
  BaselineSeries: { kind: "BaselineSeries" },
  HistogramSeries: { kind: "HistogramSeries" },
  createChart: vi.fn(
    (_element: HTMLElement, options: Record<string, unknown>) => {
      const record = {
        options,
        handlers: [] as Array<(param: unknown) => void>,
        series: [] as Array<{
          type: string;
          data: unknown[];
          options: unknown;
        }>,
        removed: false,
      };
      const chart = {
        addSeries: (type: { kind: string }, seriesOptions: unknown) => {
          const series = {
            type: type.kind,
            options: seriesOptions,
            data: [] as unknown[],
            setData: (data: unknown[]) => {
              series.data = data;
            },
          };
          record.series.push(series);
          return series;
        },
        timeScale: () => ({
          setVisibleLogicalRange: vi.fn(),
        }),
        subscribeCrosshairMove: (handler: (param: unknown) => void) => {
          record.handlers.push(handler);
        },
        unsubscribeCrosshairMove: vi.fn(),
        clearCrosshairPosition: vi.fn(),
        setCrosshairPosition: vi.fn(),
        remove: () => {
          record.removed = true;
        },
      };
      mock.charts.push(record);
      return chart;
    },
  ),
}));

const messages: Record<string, string> = {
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
};

vi.mock("next-intl", () => ({
  useTranslations:
    (namespace: string) => (key: string, values?: Record<string, unknown>) => {
      let text = messages[`${namespace}.${key}`] ?? `${namespace}.${key}`;
      for (const [name, value] of Object.entries(values ?? {}))
        text = text.replace(`{${name}}`, String(value));
      return text;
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

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  mock.charts = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

function fixture() {
  const data = emptyOverviewData(
    new Date("2026-12-30T06:35:00.000Z"),
    "Asia/Shanghai",
  );
  data.minutes[840] = {
    time: data.minutes[840].time,
    views: 1_284_930,
    newViews: 1_500,
    changePercent: 12.5,
  };
  data.minutes[841] = {
    time: data.minutes[841].time,
    views: 1_286_430,
    newViews: 1_500,
    changePercent: null,
  };
  return data;
}

async function render(data = fixture()) {
  await act(async () => {
    root.render(
      <TickerChart
        day={data.day}
        minutes={data.minutes}
        zone={data.day.zone}
      />,
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function hover(index: number) {
  const data = fixture();
  const time = Number(chartTime(data.day.date, index));
  act(() => {
    mock.charts[0]?.handlers[0]?.({ time, point: { x: 500, y: 100 } });
  });
}

describe("TickerChart", () => {
  it("renders minute wording, the estimate label, hourly ticks and no hourly controls", async () => {
    const data = fixture();
    await render(data);
    expect(container.textContent).toContain(
      "分时走势 · 逐分钟涨跌（较上一分钟）",
    );
    expect(container.textContent).toContain("逐分钟新增播放量");
    expect(
      container.querySelector('[data-testid="estimate-label"]')?.textContent,
    ).toBe("分钟数值为估算，整点边界为真实值");
    expect(container.textContent).toContain("较上一分钟上涨");
    expect(container.textContent).toContain("较上一分钟下跌");
    expect(container.textContent).toContain("0% 基准");
    expect(container.textContent).not.toContain("进行中");
    expect(container.textContent).not.toContain("当前小时");
    expect(container.textContent).not.toContain("每小时");
    expect(container.textContent).not.toContain("24 小时");
    expect(container.textContent).not.toContain("切换");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    expect(mock.charts).toHaveLength(2);
    const timeScale = mock.charts[0].options.timeScale as {
      tickMarkMaxCharacterLength: number;
      tickMarkFormatter: (time: unknown) => string;
    };
    expect(mock.charts[0].options.handleScroll).toBe(false);
    expect(mock.charts[0].options.handleScale).toBe(false);
    expect(timeScale.tickMarkMaxCharacterLength).toBe(6);
    expect(timeScale.tickMarkFormatter(chartTime(data.day.date, 0))).toBe(
      "00:00",
    );
    expect(timeScale.tickMarkFormatter(chartTime(data.day.date, 60))).toBe(
      "01:00",
    );
    expect(timeScale.tickMarkFormatter(chartTime(data.day.date, 1440))).toBe(
      "24:00",
    );

    const price = mock.charts[0].series[0];
    const volume = mock.charts[1].series[0];
    expect(price.type).toBe("BaselineSeries");
    expect(volume.type).toBe("HistogramSeries");
    expect(price.data).toHaveLength(1441);
    expect(volume.data).toHaveLength(1441);
    expect(price.data[0]).toEqual({ time: chartTime(data.day.date, 0) });
    expect(price.data[840]).toEqual({
      time: chartTime(data.day.date, 840),
      value: 12.5,
    });
    expect(price.data[841]).toEqual({ time: chartTime(data.day.date, 841) });
    expect(volume.data[840]).toEqual({
      time: chartTime(data.day.date, 840),
      value: 1_500,
      color: chartColors.positive,
    });
    expect(volume.data[841]).toEqual({
      time: chartTime(data.day.date, 841),
      value: 1_500,
      color: chartColors.positive,
    });
  });

  it("shows a three-row minute tooltip and hides it on blank minutes", async () => {
    const data = fixture();
    await render(data);
    hover(840);
    const tooltip = container.querySelector('[role="tooltip"]');
    expect(tooltip).not.toBeNull();
    expect(tooltip?.textContent).toContain("14:00（Asia/Shanghai）");
    expect(tooltip?.textContent).toContain("累计总播放量");
    expect(tooltip?.textContent).toContain("1,284,930");
    expect(tooltip?.textContent).toContain("较上一分钟新增");
    expect(tooltip?.textContent).toContain("+1,500");
    expect(tooltip?.textContent).toContain("较上一分钟涨跌");
    expect(tooltip?.textContent).toContain("+12.5%");
    expect(tooltip?.textContent).not.toContain("TikTok");
    expect(tooltip?.textContent).not.toContain("YouTube");
    expect(tooltip?.querySelectorAll(".flex.justify-between")).toHaveLength(3);

    hover(841);
    expect(container.querySelector('[role="tooltip"]')?.textContent).toContain(
      "—",
    );

    hover(0);
    expect(container.querySelector('[role="tooltip"]')).toBeNull();
  });
});
