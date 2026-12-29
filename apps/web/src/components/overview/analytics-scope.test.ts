import {
  platformSchema,
  shiftDay,
  videoMetricSchema,
  videoRankSchema,
} from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import { analyticsScope } from "./analytics-scope";

describe("analytics navigation and export scope", () => {
  it("preserves a scoped overview selection without copying unrelated parameters", () => {
    const params = new URLSearchParams({
      socialAccountId: "a+b/2",
      platform: platformSchema.enum.youtube,
      range: "7d",
      metric: "views",
    });
    const { range, account, platform, query, scope, dates } =
      analyticsScope(params);
    expect({ range, account, platform }).toEqual({
      range: "7d",
      account: "a+b/2",
      platform: platformSchema.enum.youtube,
    });
    expect(shiftDay(dates.from, 7)).toBe(dates.to);
    expect(new URLSearchParams(query).has("metric")).toBe(false);
    expect(new URLSearchParams(scope).has("scope")).toBe(false);
    expect(new URLSearchParams(query).has("scope")).toBe(false);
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
  it("adds scope=all to the shared scope, query, and video CSV for admins", () => {
    const params = new URLSearchParams({
      platform: platformSchema.enum.youtube,
      socialAccountId: "acc-1",
    });
    const { scope, query, videos } = analyticsScope(params, true);
    expect(new URLSearchParams(scope).get("scope")).toBe("all");
    expect(new URLSearchParams(query).get("scope")).toBe("all");
    expect(new URLSearchParams(videos).get("scope")).toBe("all");
    expect(videos).toBe(`${query}&rankBy=${videoMetricSchema.enum.views}`);
  });
  it("keeps an empty admin selection as the site-wide scope", () => {
    expect(analyticsScope(new URLSearchParams(), true).scope).toBe("scope=all");
    expect(analyticsScope(new URLSearchParams(), true).query).toContain(
      "scope=all",
    );
    expect(analyticsScope(new URLSearchParams()).scope).toBe("");
  });
});
