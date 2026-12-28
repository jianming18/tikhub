import { describe, expect, it } from "vitest";
import { currentPolicyRecord, needsPolicyConsent } from "./policy-record.js";

describe("member policy acceptance", () => {
  it("recognizes the current registration record", () => {
    expect(needsPolicyConsent(currentPolicyRecord())).toBe(false);
  });

  it.each([
    { termsVersion: "stale" },
    { privacyVersion: "stale" },
    { termsVersion: null },
    { privacyVersion: null },
    { policiesAcceptedAt: null },
  ])("requires review for %o", (change) => {
    expect(needsPolicyConsent({ ...currentPolicyRecord(), ...change })).toBe(
      true,
    );
  });
});
