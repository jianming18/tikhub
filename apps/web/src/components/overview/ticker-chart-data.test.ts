import type { OverviewHour } from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import {
  chartColors,
  chartTime,
  hourIndexByTime,
  priceSeriesData,
  volumeSeriesData,
} from "./ticker-chart-data";

function hour(overrides: Partial<OverviewHour> = {}): OverviewHour {
  return {
    hour: "2026-12-30T06:00:00.000Z",
    current: false,
    views: 100,
    newViews: 10,
    change: { value: 5, percent: 100 },
    platforms: {
      tiktok: { views: 80, newViews: 8 },
      youtube: { views: 20, newViews: 2 },
    },
    ...overrides,
  };
}

describe("ticker chart data", () => {
  it("maps percent change and missing hours to baseline data", () => {
    const hours = [
      hour({ change: { value: null, percent: null } }),
      hour({ change: { value: 10, percent: 25 } }),
      hour({ change: { value: -5, percent: -10 } }),
    ];
    const data = priceSeriesData(hours);
    expect(data).toEqual([
      { time: chartTime(hours[0].hour) },
      { time: chartTime(hours[1].hour), value: 25 },
      { time: chartTime(hours[2].hour), value: -10 },
    ]);
    expect(chartTime("2026-12-30T06:00:00.000Z")).toBe(1798610400);
  });

  it("colors volume bars by the change and leaves missing new views empty", () => {
    const hours = [
      hour({ newViews: null, change: { value: null, percent: null } }),
      hour({ newViews: 20, change: { value: 10, percent: 100 } }),
      hour({ newViews: 10, change: { value: -5, percent: -33.3 } }),
      hour({ newViews: 10, change: { value: 0, percent: 0 } }),
    ];
    expect(volumeSeriesData(hours)).toEqual([
      { time: chartTime(hours[0].hour) },
      {
        time: chartTime(hours[1].hour),
        value: 20,
        color: chartColors.positive,
      },
      {
        time: chartTime(hours[2].hour),
        value: 10,
        color: chartColors.negative,
      },
      {
        time: chartTime(hours[3].hour),
        value: 10,
        color: chartColors.neutral,
      },
    ]);
  });

  it("indexes hours by chart timestamp", () => {
    const hours = [
      hour({ hour: "2026-12-30T05:00:00.000Z" }),
      hour({ hour: "2026-12-30T06:00:00.000Z" }),
    ];
    expect(hourIndexByTime(hours).get(chartTime(hours[1].hour))).toBe(1);
  });
});
