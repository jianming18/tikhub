import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { OverviewMinute } from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import {
  axisTickLabel,
  chartColors,
  chartTime,
  minuteIndexByTime,
  priceSeriesData,
  volumeSeriesData,
} from "./ticker-chart-data";

const day = "2026-12-30";

function minute(
  time: string,
  overrides: Partial<OverviewMinute> = {},
): OverviewMinute {
  return {
    time,
    views: 1_000,
    newViews: 10,
    changePercent: 1,
    ...overrides,
  };
}

describe("ticker chart data", () => {
  it("maps minute percent change and blank minutes to baseline data", () => {
    const minutes = [
      minute("2026-12-30T00:00:00.000Z", {
        views: null,
        newViews: null,
        changePercent: null,
      }),
      minute("2026-12-30T00:01:00.000Z", {
        changePercent: 25,
        newViews: 20,
      }),
      minute("2026-12-30T00:02:00.000Z", {
        changePercent: -10,
        newViews: -10,
      }),
      minute("2026-12-30T00:03:00.000Z", {
        changePercent: 0,
        newViews: 0,
      }),
      minute("2026-12-30T00:04:00.000Z", {
        changePercent: null,
        newViews: 200,
      }),
    ];
    expect(priceSeriesData(minutes, day)).toEqual([
      { time: chartTime(day, 0) },
      { time: chartTime(day, 1), value: 25 },
      { time: chartTime(day, 2), value: -10 },
      { time: chartTime(day, 3), value: 0 },
      { time: chartTime(day, 4) },
    ]);
    expect(chartTime(day, 0)).toBe(
      Date.parse("2026-12-30T00:00:00.000Z") / 1000,
    );
  });

  it("colors volume bars by minute direction and leaves blank minutes empty", () => {
    const minutes = [
      minute("2026-12-30T00:00:00.000Z", {
        views: null,
        newViews: null,
        changePercent: null,
      }),
      minute("2026-12-30T00:01:00.000Z", {
        newViews: 20,
        changePercent: 100,
      }),
      minute("2026-12-30T00:02:00.000Z", {
        newViews: -10,
        changePercent: -33.3,
      }),
      minute("2026-12-30T00:03:00.000Z", {
        newViews: 0,
        changePercent: 0,
      }),
      minute("2026-12-30T00:04:00.000Z", {
        newViews: 200,
        changePercent: null,
      }),
    ];
    expect(volumeSeriesData(minutes, day)).toEqual([
      { time: chartTime(day, 0) },
      {
        time: chartTime(day, 1),
        value: 20,
        color: chartColors.positive,
      },
      {
        time: chartTime(day, 2),
        value: -10,
        color: chartColors.negative,
      },
      {
        time: chartTime(day, 3),
        value: 0,
        color: chartColors.neutral,
      },
      {
        time: chartTime(day, 4),
        value: 200,
        color: chartColors.positive,
      },
    ]);
  });

  it("labels every local hour from 00:00 to 24:00 without thinning", () => {
    expect(axisTickLabel(chartTime(day, 0), day)).toBe("00:00");
    expect(axisTickLabel(chartTime(day, 60), day)).toBe("01:00");
    expect(axisTickLabel(chartTime(day, 90), day)).toBe("01:30");
    expect(axisTickLabel(chartTime(day, 23 * 60), day)).toBe("23:00");
    expect(axisTickLabel(chartTime(day, 1440), day)).toBe("24:00");
  });

  it("indexes all 1441 wall-clock minutes by chart timestamp", () => {
    const index = minuteIndexByTime(day, 1441);
    expect(index.get(chartTime(day, 0))).toBe(0);
    expect(index.get(chartTime(day, 840))).toBe(840);
    expect(index.get(chartTime(day, 1440))).toBe(1440);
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
});
