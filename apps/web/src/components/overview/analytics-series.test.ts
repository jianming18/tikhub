import {
  accountMetricSchema,
  kpiStatusSchema,
  type Platform,
  platformSchema,
  trendResultSchema,
} from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  analyticsMetrics,
  closingChange,
  engagementRate,
  hasIsolatedPoint,
  metricDomain,
  rowsFor,
  seriesFor,
  trendHint,
} from "./analytics-series";

const { tiktok, youtube } = platformSchema.enum;
const { followers, likes, views } = accountMetricSchema.enum;
type Trend = z.output<typeof trendResultSchema>;

const sample = (date: string, value: number | null) =>
  value == null
    ? {
        date,
        value: null,
        status: kpiStatusSchema.enum.platform_unavailable,
        collectedAt: null,
      }
    : {
        date,
        value,
        status: kpiStatusSchema.enum.available,
        collectedAt: null,
      };

function trend(input: {
  from: string;
  to: string;
  series: Array<{
    platform: Platform;
    metric: Trend["series"][number]["metric"];
    points: Array<ReturnType<typeof sample>>;
  }>;
}): Trend {
  return trendResultSchema.parse({
    from: input.from,
    to: input.to,
    deltas: [],
    series: input.series.map((row) => ({
      platform: row.platform,
      socialAccountId: null,
      metric: row.metric,
      points: row.points,
    })),
  });
}

describe("analytics series", () => {
  it("keeps missing days visible and excludes the upper UTC boundary", () => {
    const rows = rowsFor(
      trend({
        from: "2026-03-01",
        to: "2026-03-04",
        series: [
          {
            platform: youtube,
            metric: views,
            points: [
              sample("2026-03-01", 4),
              sample("2026-03-03", 6),
              sample("2026-03-04", 9),
            ],
          },
        ],
      }),
      views,
    );
    expect(rows.map((row) => row.label)).toEqual([
      "2026-03-01",
      "2026-03-02",
      "2026-03-03",
    ]);
    expect(rows.map((row) => row[youtube] ?? null)).toEqual([4, null, 6]);
  });

  it("leaves missing platforms empty and keeps gaps across a month boundary", () => {
    const empty = rowsFor(
      trend({ from: "2026-03-01", to: "2026-03-04", series: [] }),
      views,
    );
    expect(empty.map((row) => row.label)).toEqual([
      "2026-03-01",
      "2026-03-02",
      "2026-03-03",
    ]);
    expect(empty.every((row) => row[youtube] === undefined)).toBe(true);

    const blank = rowsFor(
      trend({
        from: "2026-03-01",
        to: "2026-03-03",
        series: [{ platform: youtube, metric: views, points: [] }],
      }),
      views,
    );
    expect(blank.map((row) => row[youtube])).toEqual([null, null]);

    const gaps = rowsFor(
      trend({
        from: "2026-03-31",
        to: "2026-04-03",
        series: [
          {
            platform: youtube,
            metric: views,
            points: [sample("2026-03-31", 0), sample("2026-04-02", 5)],
          },
        ],
      }),
      views,
    );
    expect(gaps.map((row) => row[youtube] ?? null)).toEqual([0, null, 5]);
  });

  it("selects only the requested metric series", () => {
    const data = trend({
      from: "2026-03-01",
      to: "2026-03-02",
      series: [
        { platform: youtube, metric: views, points: [sample("2026-03-01", 3)] },
        { platform: tiktok, metric: views, points: [sample("2026-03-01", 7)] },
        { platform: youtube, metric: likes, points: [sample("2026-03-01", 1)] },
      ],
    });
    expect(seriesFor(data, views).map((row) => row.platform)).toEqual([
      youtube,
      tiktok,
    ]);
    expect(rowsFor(data, views)).toEqual([
      { label: "2026-03-01", youtube: 3, tiktok: 7 },
    ]);
    expect(rowsFor(data, followers)).toEqual([{ label: "2026-03-01" }]);
  });

  it("pads the follower domain and keeps other metrics anchored at zero", () => {
    expect(metricDomain(followers, [100, 200])).toEqual([85, 215]);
    expect(metricDomain(followers, [])).toEqual([0, "auto"]);
    expect(metricDomain(views, [10, 20])).toEqual([0, "auto"]);
  });

  it("compares closing snapshots only for complete equal windows with a positive base", () => {
    expect(closingChange([1, 0], [1, 2])).toBe(-1);
    expect(closingChange([1, 3], [1, 2])).toBe(0.5);
    expect(closingChange([1], [0])).toBeNull();
    expect(closingChange([3], [1, 2])).toBeNull();
    expect(closingChange([null, 3], [1, 2])).toBeNull();
  });

  it("keeps isolated observations visible across gaps, including zero", () => {
    expect(hasIsolatedPoint([0])).toBe(true);
    expect(hasIsolatedPoint([1, null, 2])).toBe(true);
    expect(hasIsolatedPoint([1, 2, null, 0, null])).toBe(true);
    expect(hasIsolatedPoint([1, 2, null, 3, 4])).toBe(false);
    expect(hasIsolatedPoint([null, null])).toBe(false);
  });

  it("requires two observations per line and keeps real zeroes and gaps", () => {
    const zero = { value: 0 },
      missing = { value: null };
    expect(trendHint([])).toBe("noSamples");
    expect(trendHint([[missing]])).toBe("noSamples");
    expect(
      trendHint([
        [zero, missing],
        [missing, zero],
      ]),
    ).toBe("singleDay");
    expect(trendHint([[zero, missing, zero]])).toBeNull();
    expect(trendHint([[missing], [zero, zero]])).toBeNull();
  });

  it("distinguishes unavailable platform data and failed samples", () => {
    const unsupported = {
      value: null,
      status: kpiStatusSchema.enum.platform_unavailable,
    };
    const failed = { value: null, status: kpiStatusSchema.enum.sync_failed };
    expect(trendHint([[unsupported]])).toBe("states.platform_unavailable");
    expect(trendHint([[unsupported, failed]])).toBe("states.sync_failed");
  });
});

describe("analytics metrics", () => {
  it("keeps all generic cards without accounts or samples", () => {
    expect(analyticsMetrics([])).toEqual({
      options: accountMetricSchema.options,
      available: [],
    });
    expect(analyticsMetrics([], undefined, { series: [] })).toEqual(
      analyticsMetrics([]),
    );
  });

  it("keeps all metric options when a platform or account is selected", () => {
    expect(analyticsMetrics([], tiktok).options).toEqual(
      accountMetricSchema.options,
    );
    expect(analyticsMetrics([{ id: "a", platform: youtube }]).options).toEqual(
      accountMetricSchema.options,
    );
  });

  it("keeps missing cards while allowing a measured zero to open the trend", () => {
    const { options, available } = analyticsMetrics([], tiktok, {
      series: [
        {
          platform: tiktok,
          socialAccountId: null,
          metric: followers,
          points: [
            {
              date: "2026-01-01",
              value: 0,
              status: kpiStatusSchema.enum.available,
              collectedAt: null,
            },
          ],
        },
        {
          platform: tiktok,
          socialAccountId: null,
          metric: likes,
          points: [
            {
              date: "2026-01-01",
              value: null,
              status: kpiStatusSchema.enum.sync_failed,
              collectedAt: null,
            },
          ],
        },
      ],
    });
    expect(available).toEqual([followers]);
    expect(options).toContain(likes);
  });

  it("computes TikTok engagement only with a complete matching snapshot", () => {
    const collectedAt = "2026-11-02T00:00:00Z";
    const zero = {
      value: 0,
      status: kpiStatusSchema.enum.available,
      collectedAt,
    };
    const metrics = {
      likes: zero,
      comments: zero,
      views: { ...zero, value: 50 },
    };
    const video = {
      metrics,
      platform: tiktok,
      lastCollectedAt: collectedAt,
      shares: 0,
    };
    expect(engagementRate(video)).toBe(0);
    expect(engagementRate({ ...video, shares: 2 })).toBe(4);
    expect(engagementRate({ ...video, shares: null })).toBeNull();
    expect(engagementRate({ ...video, platform: youtube })).toBeNull();
    expect(
      engagementRate({ ...video, metrics: { ...metrics, views: zero } }),
    ).toBeNull();
    expect(engagementRate({ ...video, lastCollectedAt: null })).toBeNull();
    expect(
      engagementRate({ ...video, lastCollectedAt: "2026-11-03T00:00:00Z" }),
    ).toBeNull();
  });
});
