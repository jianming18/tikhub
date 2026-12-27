import { socialAccountStatusSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { filters, matchesStatus } from "./account-filter";

it("keeps sync errors separate from expired grants and counts active grants independently", () => {
  const states = socialAccountStatusSchema.enum;
  const rows = [
    { status: states.active, lastSyncError: null },
    { status: states.active, lastSyncError: "timeout" },
    { status: states.reauth_required, lastSyncError: "expired" },
  ];
  expect(
    filters.map(
      (filter) => rows.filter((row) => matchesStatus(row, filter)).length,
    ),
  ).toEqual([3, 2, 1, 1]);
});
