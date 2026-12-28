import { expect, it } from "vitest";
import {
  trendQuerySchema,
  utcDays,
  weeklyQuerySchema,
  weekStartOf,
} from "./insights.js";

it("enumerates half-open UTC ranges across calendar boundaries", () => {
  expect(utcDays("2024-02-28", "2024-03-02")).toEqual([
    "2024-02-28",
    "2024-02-29",
    "2024-03-01",
  ]);
  expect(utcDays("2025-12-31", "2026-01-02")).toEqual([
    "2025-12-31",
    "2026-01-01",
  ]);
  expect(utcDays("2026-01-01", "2026-01-01")).toEqual([]);
});

it("requires explicit activity opt-in independently of account totals and time zone", () => {
  expect(
    trendQuerySchema.parse({ accounts: "end", timeZone: "UTC" }).activity,
  ).toBeUndefined();
  expect(trendQuerySchema.parse({ activity: "1" }).activity).toBe("1");
  expect(trendQuerySchema.safeParse({ activity: "false" }).success).toBe(false);
});

it("resolves the UTC Monday of a week across month and year boundaries", () => {
  expect(weekStartOf("2026-03-02")).toBe("2026-03-02");
  expect(weekStartOf("2026-03-08")).toBe("2026-03-02");
  expect(weekStartOf("2026-03-04")).toBe("2026-03-02");
  expect(weekStartOf("2026-01-01")).toBe("2025-12-29");
  expect(weekStartOf("2024-03-03")).toBe("2024-02-26");
  expect(weeklyQuerySchema.safeParse({ weekStart: "2026-03-02" }).success).toBe(
    true,
  );
  expect(weeklyQuerySchema.safeParse({ weekStart: "2026-03-03" }).success).toBe(
    false,
  );
});
