import {
  kpiStatusSchema,
  trendQuerySchema,
  weeklyQuerySchema,
} from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import {
  aggregateMetrics,
  endPointDelta,
  snapshotMetric,
  unavailable,
} from "./metrics.js";

const status = kpiStatusSchema.enum;
function snapshot(
  date: string,
  value: bigint | null,
  metricStatus = status.available as string,
) {
  return {
    metricDate: date,
    collectedAt: new Date(date),
    metricStates: { views: metricStatus },
    value,
  };
}
const read = (row: ReturnType<typeof snapshot>) =>
  snapshotMetric(row, "views", row.value);

describe("insight data semantics", () => {
  it.each([status.platform_unavailable, status.sync_failed])(
    "preserves %s without filling zero",
    (state) => {
      const row = snapshot("2026-03-03", null, state);
      expect(read(row)).toMatchObject({ status: state, value: null });
      expect(
        endPointDelta(
          [row],
          "2026-03-01",
          "2026-03-08",
          read,
          (row) => row.value,
        ).metric,
      ).toMatchObject({ status: state, value: null });
    },
  );

  it("uses the nearest available baseline and a comparable in-window end", () => {
    const rows = [
      snapshot("2026-02-10", 50n),
      snapshot("2026-02-24", 100n),
      snapshot("2026-03-01", 100n),
      snapshot("2026-03-03", null, status.sync_failed),
      snapshot("2026-03-08", 500n),
    ];
    expect(
      endPointDelta(rows, "2026-03-01", "2026-03-08", read, (row) => row.value),
    ).toMatchObject({
      dates: ["2026-02-24", "2026-03-01"],
      metric: { status: status.available, value: 0 },
    });
    expect(
      endPointDelta(
        rows.slice(2),
        "2026-03-01",
        "2026-03-08",
        read,
        (row) => row.value,
      ).metric,
    ).toEqual(unavailable());
  });

  it("requires complete platform aggregates and preserves observed zero in partial reports", () => {
    const valid = read(snapshot("2026-03-01", 0n));
    expect(
      aggregateMetrics([valid, unavailable(status.sync_failed)], true),
    ).toMatchObject({ status: status.sync_failed, value: null });
    expect(
      aggregateMetrics([valid, unavailable(status.sync_failed)], false),
    ).toMatchObject({ status: status.available, value: 0 });
    expect(aggregateMetrics([], false)).toEqual(unavailable());
  });

  it("requires real UTC dates, paired custom filters and a Monday for weekly reports", () => {
    expect(
      trendQuerySchema.safeParse({ from: "2026-02-30", to: "2026-03-01" })
        .success,
    ).toBe(false);
    expect(
      trendQuerySchema.safeParse({ from: "2026-01-01", to: "2026-04-02" })
        .success,
    ).toBe(false);
    expect(
      trendQuerySchema.safeParse({
        range: "90d",
        from: "2026-01-01",
        to: "2026-02-01",
      }).success,
    ).toBe(false);
    expect(
      weeklyQuerySchema.safeParse({ weekStart: "2026-03-02" }).success,
    ).toBe(true);
    expect(
      weeklyQuerySchema.safeParse({ weekStart: "2026-03-03" }).success,
    ).toBe(false);
  });
});
