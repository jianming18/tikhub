import { expect, it } from "vitest";
import { r2Limits } from "./admin.js";
import { storageSummary } from "./storage-summary.js";

it("summarizes bucket capacity and used bytes across nodes", () => {
  expect(storageSummary([])).toEqual({
    usedBytes: 0,
    totalCapacityBytes: 0,
    bucketCount: 0,
  });
  expect(
    storageSummary([
      { capacityLimitBytes: 100n, usedBytes: 10n, objectBytes: 30n },
      { capacityLimitBytes: 0n, usedBytes: 20n, objectBytes: null },
      {
        capacityLimitBytes: BigInt(r2Limits.bytes) * 2n,
        usedBytes: 5n,
        objectBytes: 5n,
      },
    ]),
  ).toEqual({
    usedBytes: 55,
    totalCapacityBytes: 100 + r2Limits.bytes + r2Limits.bytes,
    bucketCount: 3,
  });
});
