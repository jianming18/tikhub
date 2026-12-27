import { describe, expect, it } from "vitest";
import {
  accountProfilePatchSchema,
  accountProfileResultSchema,
  bulkDeleteSchema,
  bulkDraftsSchema,
  bulkTagsSchema,
  emptyAccountProfile,
} from "./governance.js";

describe("account profile", () => {
  it("keeps only local fields and supports partial edits", () => {
    expect(emptyAccountProfile).toStrictEqual({
      groupId: null,
      alias: null,
      notes: null,
    });
    expect(accountProfilePatchSchema.parse({ alias: " Team " })).toStrictEqual({
      alias: "Team",
    });
  });
  it.each([
    "preferredLanguage",
    "targetRegion",
    "timezone",
    "defaultPublishSchedule",
  ])("rejects removed field %s", (key) => {
    const patch = { [key]: null };
    expect(accountProfilePatchSchema.safeParse(patch).success).toBe(false);
    expect(
      accountProfileResultSchema.safeParse({
        id: "a",
        profile: { ...emptyAccountProfile, ...patch },
      }).success,
    ).toBe(false);
  });
});

it("validates bulk request limits, confirmation, and distinct operations", () => {
  expect(
    bulkTagsSchema.safeParse({ mediaFileIds: ["a", "a"], addTagIds: ["b"] })
      .success,
  ).toBe(false);
  expect(
    bulkTagsSchema.safeParse({
      mediaFileIds: ["a"],
      addTagIds: ["b"],
      removeTagIds: ["b"],
    }).success,
  ).toBe(false);
  expect(
    bulkTagsSchema.safeParse({
      mediaFileIds: Array.from({ length: 101 }, (_, index) => String(index)),
    }).success,
  ).toBe(false);
  expect(
    bulkDeleteSchema.safeParse({ mediaFileIds: ["a"], confirmed: false })
      .success,
  ).toBe(false);
  const target = { id: "target", mediaFileId: "media", socialAccountId: "one" };
  expect(
    bulkDraftsSchema.safeParse({
      batchId: "batch",
      targets: [target, { ...target, socialAccountId: "two" }],
    }).success,
  ).toBe(false);
  expect(
    bulkDraftsSchema.safeParse({
      batchId: "batch",
      targets: [target, { ...target, id: "other", socialAccountId: "two" }],
    }).success,
  ).toBe(true);
});
