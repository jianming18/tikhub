import { describe, expect, it } from "vitest";
import {
  emptyOverviewData,
  overviewDefaultZone,
  overviewQuerySchema,
  overviewSchema,
} from "./index.js";

const now = new Date("2026-12-30T06:35:00.000Z");

function validPayload() {
  const data = emptyOverviewData(now, "Asia/Shanghai");
  const [first] = data.minutes;
  data.minutes[840] = {
    time: data.minutes[840].time,
    views: 1_284_930,
    newViews: 1_500,
    changePercent: 0.12,
  };
  data.minutes[841] = {
    time: data.minutes[841].time,
    views: 1_286_430,
    newViews: 1_500,
    changePercent: (1500 / 1_284_930) * 100,
  };
  data.hours = [
    {
      hour: "2026-12-29T16:00:00.000Z",
      views: 1_000_000,
      newViews: 10_000,
      change: { value: 500, percent: 5 },
      platforms: {
        tiktok: { views: 700_000, newViews: 6_500 },
        youtube: { views: 300_000, newViews: 3_500 },
      },
    },
  ];
  data.summary = {
    views: 1_286_430,
    newViews: 1_500,
    changePercent: (1500 / 1_284_930) * 100,
    totalNewViews: 10_000,
    updatedAt: "2026-12-30T06:10:00.000Z",
    currentHourPending: false,
  };
  data.platforms = {
    tiktok: {
      views: 842_100,
      newViews: 6_500,
      change: { value: 300, percent: 4.8 },
      totalNewViews: 6_500,
    },
    youtube: {
      views: 442_830,
      newViews: 3_500,
      change: { value: 200, percent: 6.1 },
      totalNewViews: 3_500,
    },
  };
  expect(first.views).toBeNull();
  return data;
}

describe("overview contract", () => {
  it("accepts a 1441-point natural-day series with blank and real minutes", () => {
    const data = validPayload();
    const parsed = overviewSchema.parse(data);
    expect(parsed.minutes).toHaveLength(1441);
    expect(parsed.minutes[840]).toEqual({
      time: data.minutes[840].time,
      views: 1_284_930,
      newViews: 1_500,
      changePercent: 0.12,
    });
    expect(parsed.minutes[841].views).toBe(1_286_430);
    expect(parsed.minutes[0]).toMatchObject({
      views: null,
      newViews: null,
      changePercent: null,
    });
    expect(parsed.day).toMatchObject({
      date: "2026-12-30",
      zone: "Asia/Shanghai",
    });
    expect(parsed.hours[0].platforms.tiktok.views).toBe(700_000);
    expect(parsed.summary.views).toBe(1_286_430);
    expect(parsed.platforms.youtube.totalNewViews).toBe(3_500);
  });

  it("rejects wrong lengths, missing fields, invalid values and platform minute fields", () => {
    const base = validPayload();
    expect(
      overviewSchema.safeParse({
        ...base,
        minutes: base.minutes.slice(0, 1440),
      }).success,
    ).toBe(false);
    const missing = structuredClone(base) as Record<string, unknown>;
    delete missing.summary;
    expect(overviewSchema.safeParse(missing).success).toBe(false);
    const blankWithDelta = structuredClone(base);
    blankWithDelta.minutes[0] = {
      time: blankWithDelta.minutes[0].time,
      views: null,
      newViews: 5,
      changePercent: null,
    };
    expect(overviewSchema.safeParse(blankWithDelta).success).toBe(false);
    const negative = structuredClone(base);
    negative.minutes[0] = {
      time: negative.minutes[0].time,
      views: -1,
      newViews: 0,
      changePercent: null,
    };
    expect(overviewSchema.safeParse(negative).success).toBe(false);
    const platformMinute = structuredClone(base);
    Object.assign(platformMinute.minutes[0], {
      platforms: { tiktok: { views: 1, newViews: 1 } },
    });
    expect(overviewSchema.safeParse(platformMinute).success).toBe(false);
    const badZone = structuredClone(base);
    badZone.day.zone = "Invalid/Zone";
    expect(overviewSchema.safeParse(badZone).success).toBe(false);
  });

  it("defaults the request zone to Asia/Shanghai and rejects invalid zones", () => {
    expect(overviewDefaultZone).toBe("Asia/Shanghai");
    expect(overviewQuerySchema.parse({})).toEqual({ zone: "Asia/Shanghai" });
    expect(overviewQuerySchema.parse({ zone: "UTC" })).toEqual({ zone: "UTC" });
    expect(overviewQuerySchema.parse({ zone: " Asia/Kolkata " })).toEqual({
      zone: "Asia/Kolkata",
    });
    expect(
      overviewQuerySchema.safeParse({ zone: "Invalid/Zone" }).success,
    ).toBe(false);
    expect(overviewQuerySchema.safeParse({ zone: "+05:30" }).success).toBe(
      false,
    );
  });
});
