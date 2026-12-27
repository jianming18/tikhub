import { describe, expect, it } from "vitest";
import {
  defaultSupportEmail,
  publicContactSchema,
  storedPublicContactSchema,
} from "./admin.js";
import { legalVersions } from "./auth.js";

describe("published policy details", () => {
  const dates = { effectiveOn: "2026-03-01", updatedOn: "2026-02-28" };
  it("discards dates from an earlier revision without dropping other settings", () => {
    const terms = { ...dates, version: legalVersions.terms };
    const stored = {
      supportEmail: "editor@example.test",
      operatorName: "Publisher",
      terms,
      privacy: { ...dates, version: "old" },
    };
    expect(publicContactSchema.safeParse(stored).success).toBe(false);
    expect(storedPublicContactSchema.parse(stored)).toEqual({
      operatorName: stored.operatorName,
      supportEmail: stored.supportEmail,
      terms,
    });
  });
  it("does not invent dates or an operator on a fresh install", () => {
    expect(storedPublicContactSchema.parse({})).toEqual({
      supportEmail: defaultSupportEmail,
      operatorName: "",
    });
  });
  it("rejects undeclared fields and invalid calendar dates", () => {
    expect(publicContactSchema.safeParse({ secret: "unused" }).success).toBe(
      false,
    );
    expect(
      publicContactSchema.safeParse({
        privacy: {
          ...dates,
          version: legalVersions.privacy,
          updatedOn: "2026-02-29",
        },
      }).success,
    ).toBe(false);
  });
});
