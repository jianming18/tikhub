import {
  accountMetricSchema,
  kpiStatusSchema,
  platformSchema,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { analyticsMetrics, engagementRate } from "./analytics-metrics";

const { tiktok, youtube } = platformSchema.enum;
const { followers, likes } = accountMetricSchema.enum;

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
