import { adminOverviewSchema } from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import { storageDays } from "./metric-days";

describe("admin chart data", () => {
  it("rejects absent seven-day series but accepts measured zero and gaps", () => {
    const daily = Array.from({ length: 7 }, (_, i) => ({
      date: `2026-01-0${i + 1}`,
      registrations: 0,
      activeUsers: null,
    }));
    const schema = adminOverviewSchema.shape.daily;
    expect(schema.safeParse([]).success).toBe(false);
    expect(schema.safeParse(daily).success).toBe(true);
    expect(schema.safeParse(daily.slice(1)).success).toBe(false);
  });
  it("keeps isolated zero snapshots between missing and incomplete days", () => {
    const range = { from: "2026-01-01", to: "2026-01-04" };
    const nodes = [{ id: "a" }, { id: "b" }];
    const rows = [
      ...nodes.map(({ id }) => ({
        storageNodeId: id,
        date: "2026-01-02",
        usedBytes: 0,
      })),
      { storageNodeId: "a", date: "2026-01-03", usedBytes: 7 },
    ];
    expect(storageDays(range, nodes, rows).map((r) => r.used)).toEqual([
      null,
      0,
      null,
    ]);
    expect(storageDays(range, [], rows).every((r) => r.used === null)).toBe(
      true,
    );
  });
});
