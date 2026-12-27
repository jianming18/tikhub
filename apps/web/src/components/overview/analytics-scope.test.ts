import {
  accountMetricSchema,
  overviewRangeSchema,
  platformSchema,
  shiftDay,
  videoRankSchema,
} from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import { analyticsHref, analyticsScope } from "./analytics-scope";

describe("analytics navigation and export scope", () => {
  it("preserves a scoped overview selection without copying unrelated parameters", () => {
    const filters = new URLSearchParams({
      socialAccountId: "a+b/2",
      platform: platformSchema.enum.youtube,
    });
    const href = analyticsHref(
      overviewRangeSchema.enum["7d"],
      filters.toString(),
      accountMetricSchema.enum.views,
    );
    const params = new URL(href, "https://example.test").searchParams;
    expect(params.get("metric")).toBe(accountMetricSchema.enum.views);
    expect(params.get("view")).toBe("analytics");
    const { range, account, platform, query, dates } = analyticsScope(params);
    expect({ range, account, platform }).toEqual({
      range: "7d",
      account: "a+b/2",
      platform: platformSchema.enum.youtube,
    });
    expect(shiftDay(dates.from, 7)).toBe(dates.to);
    expect(new URLSearchParams(query).has("metric")).toBe(false);
  });
  it("uses the same 90-day window for trends and video CSV", () => {
    const { dates, query, videos } = analyticsScope(
      new URLSearchParams({
        range: "90d",
        rankBy: videoRankSchema.enum.growth,
      }),
    );
    expect(shiftDay(dates.from, 90)).toBe(dates.to);
    expect(videos).toBe(`${query}&rankBy=${videoRankSchema.enum.growth}`);
  });
  it("honors valid custom dates and falls back when the range exceeds 90 days", () => {
    const params = new URLSearchParams({
      from: "2026-01-01",
      to: "2026-04-01",
    });
    expect(analyticsScope(params).dates).toEqual({
      from: "2026-01-01",
      to: "2026-04-01",
    });
    params.set("to", "2026-04-02");
    const { custom, dates } = analyticsScope(params);
    expect(custom).toBeUndefined();
    expect(shiftDay(dates.from, 30)).toBe(dates.to);
  });
});
