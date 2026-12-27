import { expect, it } from "vitest";
import { r2Limits } from "./admin.js";
import { r2Allocation } from "./r2-allocation.js";

const node = {
  status: "active" as const,
  fresh: true,
  classA: 0,
  classB: 0,
  capacityLimitBytes: 0,
  objectBytes: 0,
  usedBytes: 0,
  reservedBytes: 0,
};
it("restores writes only after both cloud and local space are free", () => {
  for (const field of ["usedBytes", "objectBytes", "reservedBytes"]) {
    expect(r2Allocation({ ...node, [field]: r2Limits.bytes })).toMatchObject({
      pauseReason: "STORAGE_LIMIT",
      writeAvailable: false,
    });
  }
  expect(r2Allocation(node).writeAvailable).toBe(true);
  for (const status of ["disabled", "readonly"] as const)
    expect(r2Allocation({ ...node, status })).toMatchObject({
      pauseReason: null,
      writeAvailable: false,
    });
});
it("fails closed for missing statistics, protected budgets and expiring upload windows", () => {
  expect(r2Allocation({ ...node, fresh: false }).pauseReason).toBe(
    "STATS_UNAVAILABLE",
  );
  expect(r2Allocation({ ...node, classA: null }).writeAvailable).toBe(false);
  expect(r2Allocation({ ...node, classA: r2Limits.a }).pauseReason).toBe(
    "CLASS_A_LIMIT",
  );
  expect(r2Allocation({ ...node, classB: r2Limits.b }).pauseReason).toBe(
    "CLASS_B_LIMIT",
  );
  expect(
    r2Allocation({
      ...node,
      periodEnd: new Date(Date.now() + 1000).toISOString(),
    }).pauseReason,
  ).toBe("PERIOD_END");
});
