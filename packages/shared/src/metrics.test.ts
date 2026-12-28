import { expect, it } from "vitest";
import { exactMetrics } from "./metrics.js";

it("converts platform metrics to exact bigint values while preserving nulls", () => {
  expect(
    exactMetrics({
      followerCount: 0,
      totalViews: 123,
      totalLikes: null,
      videoCount: 7,
    }),
  ).toEqual({
    followerCount: 0n,
    totalViews: 123n,
    totalLikes: null,
    videoCount: 7n,
  });
});
