import { describe, expect, it } from "vitest";
import { aggregateTicker, type TickerSnapshot } from "./ticker.js";

const now = new Date("2026-12-30T06:35:00.000Z");
const hour = (offset: number) =>
  new Date(Date.parse("2026-12-30T06:00:00.000Z") + offset * 3_600_000);
const snapshot = (
  socialAccountId: string,
  platform: TickerSnapshot["platform"],
  offset: number,
  views: bigint,
  collectedAt = new Date(hour(offset).getTime() + 10 * 60_000),
): TickerSnapshot => ({
  socialAccountId,
  platform,
  hourStart: hour(offset),
  views,
  collectedAt,
});

describe("aggregateTicker", () => {
  it("returns 24 empty buckets without inventing zeros", () => {
    const result = aggregateTicker([], now);
    expect(result.hours).toHaveLength(24);
    expect(result.hours[0]).toMatchObject({
      hour: hour(-23).toISOString(),
      current: false,
      views: null,
      newViews: null,
      change: { value: null, percent: null },
    });
    expect(result.hours.at(-1)).toMatchObject({
      hour: hour(0).toISOString(),
      current: true,
      views: null,
    });
    expect(result.summary).toEqual({
      views: null,
      newViews: null,
      change: { value: null, percent: null },
      totalNewViews: null,
      updatedAt: null,
      currentHourPending: false,
    });
    expect(result.platforms.tiktok.views).toBeNull();
    expect(result.platforms.youtube.totalNewViews).toBeNull();
  });

  it("carries account snapshots forward, keeps missing hours empty, and computes baseline change", () => {
    const result = aggregateTicker(
      [
        snapshot("a", "tiktok", -25, 100n),
        snapshot("a", "tiktok", -24, 110n),
        snapshot("a", "tiktok", -23, 130n),
        snapshot("b", "youtube", -2, 50n),
        snapshot("b", "youtube", -1, 80n),
        snapshot("b", "youtube", 0, 120n),
        snapshot("future", "tiktok", 1, 999n),
      ],
      now,
    );
    const first = result.hours[0];
    expect(first.hour).toBe(hour(-23).toISOString());
    expect(first.views).toBe(130);
    expect(first.newViews).toBe(20);
    expect(first.change).toEqual({ value: 10, percent: 100 });
    expect(first.platforms).toEqual({
      tiktok: { views: 130, newViews: 20 },
      youtube: { views: null, newViews: null },
    });
    const beforeB = result.hours[20];
    expect(beforeB.views).toBe(130);
    expect(beforeB.newViews).toBe(0);
    expect(beforeB.change).toEqual({ value: 0, percent: null });
    expect(beforeB.platforms.youtube).toEqual({
      views: null,
      newViews: null,
    });
    const atB = result.hours[21];
    expect(atB.views).toBe(180);
    expect(atB.newViews).toBe(50);
    expect(atB.change).toEqual({ value: 50, percent: null });
    expect(atB.platforms.youtube.newViews).toBeNull();
    expect(atB.platforms).toEqual({
      tiktok: { views: 130, newViews: 0 },
      youtube: { views: 50, newViews: null },
    });
    const last = result.hours.at(-1);
    expect(last).toMatchObject({
      current: true,
      views: 250,
      newViews: 40,
      change: { value: 10, percent: (10 / 30) * 100 },
      platforms: {
        tiktok: { views: 130, newViews: 0 },
        youtube: { views: 120, newViews: 40 },
      },
    });
    expect(result.summary).toEqual({
      views: 250,
      newViews: 40,
      change: { value: 10, percent: (10 / 30) * 100 },
      totalNewViews: 140,
      updatedAt: "2026-12-30T06:10:00.000Z",
      currentHourPending: false,
    });
    expect(result.platforms).toEqual({
      tiktok: {
        views: 130,
        newViews: 0,
        change: { value: 0, percent: null },
        totalNewViews: 20,
      },
      youtube: {
        views: 120,
        newViews: 40,
        change: { value: 10, percent: (10 / 30) * 100 },
        totalNewViews: 70,
      },
    });
  });

  it("reports the decline at the hour whose snapshot drops to zero", () => {
    const result = aggregateTicker(
      [snapshot("a", "tiktok", -12, 100n), snapshot("a", "tiktok", -11, 0n)],
      now,
    );
    expect(result.hours[11]).toMatchObject({
      hour: hour(-12).toISOString(),
      views: 100,
      newViews: null,
    });
    expect(result.hours[12]).toMatchObject({
      hour: hour(-11).toISOString(),
      views: 0,
      newViews: -100,
      change: { value: null, percent: null },
    });
    expect(result.hours[13]).toMatchObject({
      hour: hour(-10).toISOString(),
      views: 0,
      newViews: 0,
      change: { value: 100, percent: null },
    });
    expect(result.hours.at(-1)).toMatchObject({
      views: 0,
      newViews: 0,
    });
  });

  it("leaves the first available hour without a delta or percentage", () => {
    const result = aggregateTicker(
      [
        snapshot("a", "tiktok", -3, 10n),
        snapshot("a", "tiktok", -2, 25n),
        snapshot("a", "tiktok", -1, 40n),
        snapshot("a", "tiktok", 0, 60n),
      ],
      now,
    );
    expect(result.hours[20]).toMatchObject({
      views: 10,
      newViews: null,
      change: { value: null, percent: null },
    });
    expect(result.hours[21]).toMatchObject({
      views: 25,
      newViews: 15,
      change: { value: null, percent: null },
    });
    expect(result.hours[22]).toMatchObject({
      views: 40,
      newViews: 15,
      change: { value: 0, percent: 0 },
    });
    expect(result.hours[23]).toMatchObject({
      views: 60,
      newViews: 20,
      change: { value: 5, percent: (5 / 15) * 100 },
    });
  });
});
