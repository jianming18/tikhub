import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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

  it("keeps lightweight-charts colors in sync with the CSS theme", () => {
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../../app/globals.css"),
      "utf8",
    );
    const colors = new Map(
      Array.from(
        css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g),
      ).map((match) => [match[1], match[2].toLowerCase()]),
    );
    const pairs = {
      positive: "positive",
      negative: "negative",
      neutral: "secondary",
      panel: "panel",
      canvas: "canvas",
      foreground: "foreground",
      muted: "muted-foreground",
      border: "border",
    } as const;
    for (const [key, token] of Object.entries(pairs)) {
      expect(colors.get(token), `--color-${token}`).toBeDefined();
      expect(chartColors[key as keyof typeof pairs], key).toBe(
        colors.get(token),
      );
    }
  });

  it("indexes hours by chart timestamp", () => {
    const hours = [
      hour({ hour: "2026-12-30T05:00:00.000Z" }),
      hour({ hour: "2026-12-30T06:00:00.000Z" }),
    ];
    expect(hourIndexByTime(hours).get(chartTime(hours[1].hour))).toBe(1);
  });
});
