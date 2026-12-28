import { storageNodeStatusSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { allocationUsage } from "./media.js";

const node = {
  status: storageNodeStatusSchema.enum.active,
  syncError: null,
  periodStart: new Date("2026-01-01T00:00:00.000Z"),
  periodEnd: new Date("2026-02-01T00:00:00.000Z"),
  objectBytes: null,
  classA: null,
  classB: null,
  sampleAt: null,
  operationsAt: null,
  capacityLimitBytes: 0n,
  usedBytes: 0n,
};

it("keeps estimated operations and reservations separate from sampled storage", () => {
  expect(allocationUsage(node, 3, 5, "17")).toEqual({
    status: node.status,
    fresh: false,
    periodStart: node.periodStart.toISOString(),
    periodEnd: node.periodEnd.toISOString(),
    classA: 3,
    classB: 5,
    capacityLimitBytes: 0,
    usedBytes: 0,
    objectBytes: null,
    reservedBytes: 17,
  });
  expect(
    allocationUsage({ ...node, objectBytes: 11n }, 3, 5, "17").objectBytes,
  ).toBe(11);
});
