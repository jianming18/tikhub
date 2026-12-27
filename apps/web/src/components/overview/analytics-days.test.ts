import { expect, it } from "vitest";
import {
  analyticsDays,
  closingChange,
  completeSum,
  utcRows,
} from "./analytics-days";

it("keeps missing days visible and excludes the upper UTC boundary", () => {
  const sample = { views: { youtube: 4 }, hours: { youtube: 0 }, net: -2 };
  const days = analyticsDays(
    "2026-03-01",
    "2026-03-04",
    ["04", "03", "01"].map((day) => ({ ...sample, date: `2026-03-${day}` })),
  );
  expect(days?.map((d) => d?.net ?? null)).toEqual([-2, null, -2]);
  expect(completeSum(days?.map((d) => d?.views.youtube) ?? [])).toBeNull();
  expect(analyticsDays("2026-03-01", "2026-03-04", [])).toBeUndefined();
});
it("distinguishes measured zero from incomplete totals", () => {
  expect(completeSum([0, 0])).toBe(0);
  expect(completeSum([-3, 1])).toBe(-2);
  expect(completeSum([2, null])).toBeNull();
  expect(completeSum([])).toBeNull();
});

it("keeps gaps in cumulative snapshots across a month boundary", () => {
  const values = new Map([
    ["2026-03-31", 0],
    ["2026-04-02", 5],
  ]);
  expect(
    utcRows("2026-03-31", "2026-04-03", (date) => values.get(date) ?? null),
  ).toEqual([0, null, 5]);
});

it("compares closing snapshots only for complete equal windows with a positive base", () => {
  expect(closingChange([1, 0], [1, 2])).toBe(-1);
  expect(closingChange([1, 3], [1, 2])).toBe(0.5);
  expect(closingChange([1], [0])).toBeNull();
  expect(closingChange([3], [1, 2])).toBeNull();
  expect(closingChange([null, 3], [1, 2])).toBeNull();
});
