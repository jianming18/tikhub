import { expect, it } from "vitest";
import { publishSubmitSchema } from "./publish-targets.js";

it("accepts one or two distinct accounts and rejects duplicate or excess accounts", () => {
  const valid = (...accounts: string[]) =>
    publishSubmitSchema.safeParse({
      batchId: "batch",
      targets: accounts.map((socialAccountId, i) => ({
        id: String(i),
        socialAccountId,
        mediaFileId: "video",
        copy: null,
        scheduledAt: null,
        scheduleTimeZone: null,
        platformParams: {},
      })),
    }).success;
  expect(valid("a")).toBe(true);
  expect(valid("a", "b")).toBe(true);
  expect(valid("a", "a")).toBe(false);
  expect(valid("a", "b", "c")).toBe(false);
});
