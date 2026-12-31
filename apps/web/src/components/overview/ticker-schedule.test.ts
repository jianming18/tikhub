import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  nextUtcHour,
  overviewPath,
  retryDelay,
  settleDelay,
} from "./ticker-schedule";

describe("ticker schedule", () => {
  it("aligns the next refresh to the next UTC hour", () => {
    expect(nextUtcHour(Date.parse("2026-12-30T06:35:00.000Z"))).toBe(
      Date.parse("2026-12-30T07:00:00.000Z"),
    );
    expect(nextUtcHour(Date.parse("2026-12-30T06:00:00.000Z"))).toBe(
      Date.parse("2026-12-30T07:00:00.000Z"),
    );
    expect(nextUtcHour(Date.parse("2026-12-30T23:59:59.999Z"))).toBe(
      Date.parse("2026-12-31T00:00:00.000Z"),
    );
    expect(HOUR_MS).toBe(3_600_000);
  });

  it("backs off at 30s, 1m, 2m, then 5m", () => {
    expect([0, 1, 2, 3, 4].map(retryDelay)).toEqual([
      30_000, 60_000, 120_000, 300_000, 300_000,
    ]);
  });

  it("rechecks a pending current hour at 30s, 1m, then 2m", () => {
    expect([0, 1, 2, 3].map(settleDelay)).toEqual([
      30_000, 60_000, 120_000, 120_000,
    ]);
  });

  it("encodes the display zone in the overview query", () => {
    expect(overviewPath("Asia/Shanghai")).toBe(
      "/api/overview?zone=Asia%2FShanghai",
    );
    expect(overviewPath("America/New_York")).toBe(
      "/api/overview?zone=America%2FNew_York",
    );
  });
});
