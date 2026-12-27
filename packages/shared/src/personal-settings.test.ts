import { describe, expect, it } from "vitest";
import { aiCandidateOptionsSchema } from "./ai-candidates.js";
import { notificationLoginTarget } from "./notification-links.js";

describe("personal settings contracts", () => {
  it("keeps optional copy generation style and validates its length", () => {
    const input = { action: "rewrite" };
    expect(aiCandidateOptionsSchema.safeParse(input).success).toBe(true);
    const style = { tone: "自然", length: "short", brandDescription: "简介" };
    expect(aiCandidateOptionsSchema.parse({ ...input, style }).style).toEqual(
      style,
    );
    expect(
      aiCandidateOptionsSchema.safeParse({
        ...input,
        style: { length: "invalid" },
      }).success,
    ).toBe(false);
  });

  it("links through sign-in with a safely constrained workspace destination", () => {
    expect(notificationLoginTarget("/publish?record=record%2F%23%3F1")).toBe(
      "/publish?record=record%2F%23%3F1",
    );
    expect(
      notificationLoginTarget("//example.test/publish?record=1"),
    ).toBeUndefined();
    expect(
      notificationLoginTarget("/publish?record=1&token=secret"),
    ).toBeUndefined();
    expect(notificationLoginTarget("/accounts?account=mine")).toBe(
      "/accounts?account=mine",
    );
    expect(notificationLoginTarget("/media")).toBe("/media");
  });
});
