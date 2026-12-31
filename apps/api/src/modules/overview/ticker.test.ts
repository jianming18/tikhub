import { describe, expect, it } from "vitest";
import { aggregateTicker, type TickerSnapshot } from "./ticker.js";

const now = new Date("2026-12-30T06:35:00.000Z");
const minuteMs = 60_000;

function snapshot(
  socialAccountId: string,
  platform: TickerSnapshot["platform"],
  hour: string,
  views: bigint,
  collectedMinutes = 10,
): TickerSnapshot {
  const hourStart = new Date(hour);
  return {
    socialAccountId,
    platform,
    hourStart,
    views,
    collectedAt: new Date(hourStart.getTime() + collectedMinutes * minuteMs),
  };
}

function minute(data: ReturnType<typeof aggregateTicker>, iso: string) {
  const found = data.minutes.find((item) => item.time === iso);
  if (!found) throw new Error(`Missing minute ${iso}`);
  return found;
}

describe("aggregateTicker", () => {
  it("returns empty natural-day data without inventing zeros", () => {
    const result = aggregateTicker([], now, false, "UTC");
    expect(result.day).toEqual({
      date: "2026-12-30",
      zone: "UTC",
      start: "2026-12-30T00:00:00.000Z",
      end: "2026-12-31T00:00:00.000Z",
    });
    expect(result.minutes).toHaveLength(1441);
    expect(
      result.minutes.every(
        (item) =>
          item.views === null &&
          item.newViews === null &&
          item.changePercent === null,
      ),
    ).toBe(true);
    expect(result.hours).toEqual([]);
    expect(result.summary).toEqual({
      views: null,
      newViews: null,
      changePercent: null,
      totalNewViews: null,
      updatedAt: null,
      currentHourPending: false,
    });
    expect(result.platforms).toEqual({
      tiktok: {
        views: null,
        newViews: null,
        change: { value: null, percent: null },
        totalNewViews: null,
      },
      youtube: {
        views: null,
        newViews: null,
        change: { value: null, percent: null },
        totalNewViews: null,
      },
    });
  });

  it("defaults to the Asia/Shanghai display day", () => {
    const result = aggregateTicker(
      [
        snapshot("a", "tiktok", "2026-12-29T16:00:00.000Z", 10n),
        snapshot("a", "tiktok", "2026-12-30T06:00:00.000Z", 20n),
      ],
      now,
    );
    expect(result.day).toMatchObject({
      date: "2026-12-30",
      zone: "Asia/Shanghai",
      start: "2026-12-29T16:00:00.000Z",
      end: "2026-12-30T16:00:00.000Z",
    });
    expect(result.hours.map((entry) => entry.hour)).toEqual([
      "2026-12-29T16:00:00.000Z",
      "2026-12-30T06:00:00.000Z",
    ]);
    expect(result.summary.views).toBe(20);
  });

  it("carries accounts forward, keeps real platform subtotals and derives summary from the last minute", () => {
    const snapshots = [
      snapshot("a", "tiktok", "2026-12-29T22:00:00.000Z", 100n),
      snapshot("a", "tiktok", "2026-12-29T23:00:00.000Z", 110n),
      snapshot("a", "tiktok", "2026-12-30T00:00:00.000Z", 130n),
      snapshot("a", "tiktok", "2026-12-30T03:00:00.000Z", 150n),
      snapshot("a", "tiktok", "2026-12-30T04:00:00.000Z", 180n),
      snapshot("a", "tiktok", "2026-12-30T05:00:00.000Z", 200n),
      snapshot("a", "tiktok", "2026-12-30T06:00:00.000Z", 230n),
      snapshot("b", "youtube", "2026-12-29T23:00:00.000Z", 50n),
      snapshot("b", "youtube", "2026-12-30T00:00:00.000Z", 60n),
      snapshot("b", "youtube", "2026-12-30T01:00:00.000Z", 80n),
      snapshot("b", "youtube", "2026-12-30T02:00:00.000Z", 90n),
      snapshot("b", "youtube", "2026-12-30T03:00:00.000Z", 100n),
      snapshot("b", "youtube", "2026-12-30T04:00:00.000Z", 110n),
      snapshot("b", "youtube", "2026-12-30T05:00:00.000Z", 120n),
      snapshot("b", "youtube", "2026-12-30T06:00:00.000Z", 140n),
      snapshot("future", "tiktok", "2026-12-30T07:00:00.000Z", 9_999n, 5),
    ];
    const result = aggregateTicker(snapshots, now, true, "UTC");
    expect(result.summary.currentHourPending).toBe(true);
    expect(result.hours[0]).toMatchObject({
      hour: "2026-12-30T00:00:00.000Z",
      views: 190,
      newViews: 30,
      change: { value: -30, percent: -50 },
      platforms: {
        tiktok: { views: 130, newViews: 20 },
        youtube: { views: 60, newViews: 10 },
      },
    });
    expect(result.hours[1]).toMatchObject({
      hour: "2026-12-30T01:00:00.000Z",
      views: 210,
      newViews: 20,
      platforms: {
        tiktok: { views: 130, newViews: 0 },
        youtube: { views: 80, newViews: 20 },
      },
    });
    expect(result.hours[2]).toMatchObject({
      hour: "2026-12-30T02:00:00.000Z",
      views: 220,
      platforms: {
        tiktok: { views: 130, newViews: 0 },
        youtube: { views: 90, newViews: 10 },
      },
    });
    expect(result.hours[3]).toMatchObject({
      hour: "2026-12-30T03:00:00.000Z",
      views: 250,
      newViews: 30,
      platforms: {
        tiktok: { views: 150, newViews: 20 },
        youtube: { views: 100, newViews: 10 },
      },
    });
    expect(result.hours.at(-1)).toMatchObject({
      hour: "2026-12-30T06:00:00.000Z",
      views: 370,
      newViews: 50,
      platforms: {
        tiktok: { views: 230, newViews: 30 },
        youtube: { views: 140, newViews: 20 },
      },
    });

    for (const [iso, views] of [
      ["2026-12-30T00:00:00.000Z", 190],
      ["2026-12-30T01:00:00.000Z", 210],
      ["2026-12-30T02:00:00.000Z", 220],
      ["2026-12-30T03:00:00.000Z", 250],
      ["2026-12-30T04:00:00.000Z", 290],
      ["2026-12-30T05:00:00.000Z", 320],
      ["2026-12-30T06:00:00.000Z", 370],
    ] as const)
      expect(minute(result, iso).views).toBe(views);
    expect(minute(result, "2026-12-30T06:01:00.000Z")).toMatchObject({
      views: null,
      newViews: null,
      changePercent: null,
    });

    const last = minute(result, "2026-12-30T06:00:00.000Z");
    expect(result.summary.views).toBe(370);
    expect(result.summary.newViews).toBe(last.newViews);
    expect(result.summary.changePercent).toBe(last.changePercent);
    expect(result.summary.totalNewViews).toBe(210);
    expect(result.summary.updatedAt).toBe("2026-12-30T06:10:00.000Z");
    expect(result.summary.currentHourPending).toBe(true);
    expect(result.platforms).toEqual({
      tiktok: {
        views: 230,
        newViews: 30,
        change: { value: 10, percent: 50 },
        totalNewViews: 120,
      },
      youtube: {
        views: 140,
        newViews: 20,
        change: { value: 10, percent: 100 },
        totalNewViews: 90,
      },
    });
  });

  it("renders a missing whole hour as 60 minutes of 0 and participates in change", () => {
    const snapshots = [
      snapshot("a", "tiktok", "2026-12-29T22:00:00.000Z", 50n),
      snapshot("a", "tiktok", "2026-12-29T23:00:00.000Z", 80n),
      snapshot("a", "tiktok", "2026-12-30T00:00:00.000Z", 100n),
      snapshot("a", "tiktok", "2026-12-30T02:00:00.000Z", 200n),
      snapshot("a", "tiktok", "2026-12-30T03:00:00.000Z", 210n),
      snapshot("a", "tiktok", "2026-12-30T04:00:00.000Z", 220n),
      snapshot("a", "tiktok", "2026-12-30T05:00:00.000Z", 230n),
      snapshot("a", "tiktok", "2026-12-30T06:00:00.000Z", 240n),
    ];
    const result = aggregateTicker(snapshots, now, false, "UTC");
    expect(result.hours.map((entry) => entry.hour)).toEqual([
      "2026-12-30T00:00:00.000Z",
      "2026-12-30T02:00:00.000Z",
      "2026-12-30T03:00:00.000Z",
      "2026-12-30T04:00:00.000Z",
      "2026-12-30T05:00:00.000Z",
      "2026-12-30T06:00:00.000Z",
    ]);
    expect(result.hours[1]).toMatchObject({
      hour: "2026-12-30T02:00:00.000Z",
      views: 200,
      newViews: null,
      change: { value: null, percent: null },
    });
    expect(result.hours[2]).toMatchObject({
      hour: "2026-12-30T03:00:00.000Z",
      views: 210,
      newViews: 10,
      change: { value: null, percent: null },
    });
    expect(result.hours[3]).toMatchObject({
      hour: "2026-12-30T04:00:00.000Z",
      views: 220,
      newViews: 10,
      change: { value: 0, percent: 0 },
    });
    for (let offset = 0; offset < 60; offset++) {
      const time = new Date(
        Date.parse("2026-12-30T01:00:00.000Z") + offset * minuteMs,
      ).toISOString();
      expect(minute(result, time).views).toBe(0);
    }
    expect(minute(result, "2026-12-30T00:59:00.000Z").views).toBe(100);
    expect(minute(result, "2026-12-30T01:00:00.000Z")).toMatchObject({
      views: 0,
      newViews: -100,
      changePercent: -100,
    });
    expect(minute(result, "2026-12-30T02:00:00.000Z")).toMatchObject({
      views: 200,
      newViews: 200,
      changePercent: null,
    });
    expect(result.summary.views).toBe(240);
    expect(result.summary.totalNewViews).toBe(60);
    expect(result.platforms.tiktok.views).toBe(240);
    expect(result.platforms.tiktok.totalNewViews).toBe(60);
  });

  it("ignores future snapshots and uses collectedAt of relevant rows", () => {
    const result = aggregateTicker(
      [
        snapshot("a", "tiktok", "2026-12-30T05:00:00.000Z", 10n, 20),
        snapshot("a", "tiktok", "2026-12-30T07:00:00.000Z", 99n, 5),
      ],
      now,
      false,
      "UTC",
    );
    expect(result.summary.views).toBe(10);
    expect(result.summary.newViews).toBe(10);
    expect(result.summary.changePercent).toBeNull();
    expect(result.summary.updatedAt).toBe("2026-12-30T05:20:00.000Z");
    expect(result.hours).toHaveLength(1);
    expect(result.hours[0]).toMatchObject({
      hour: "2026-12-30T05:00:00.000Z",
      views: 10,
      newViews: null,
    });
    expect(result.platforms.tiktok.views).toBe(10);
    expect(result.platforms.tiktok.newViews).toBeNull();
  });
});
