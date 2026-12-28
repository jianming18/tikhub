import { expect, it } from "vitest";
import { engagementRatePercent } from "./engagement.js";

it("computes engagement rate percent only with complete positive counts", () => {
  expect(
    engagementRatePercent({ views: 50, likes: 0, comments: 0, shares: 2 }),
  ).toBe(4);
  expect(
    engagementRatePercent({ views: 50, likes: 0, comments: 0, shares: 0 }),
  ).toBe(0);
  expect(
    engagementRatePercent({ views: 0, likes: 1, comments: 1, shares: 1 }),
  ).toBeNull();
  expect(
    engagementRatePercent({ views: null, likes: 1, comments: 1, shares: 1 }),
  ).toBeNull();
  expect(
    engagementRatePercent({ views: 50, likes: null, comments: 1, shares: 1 }),
  ).toBeNull();
  expect(
    engagementRatePercent({ views: 50, likes: 1, comments: null, shares: 1 }),
  ).toBeNull();
  expect(
    engagementRatePercent({ views: 50, likes: 1, comments: 1, shares: null }),
  ).toBeNull();
});
