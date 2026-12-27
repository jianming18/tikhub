import { kpiStatusSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { hasIsolatedPoint, trendHint } from "./platform-trend";

it("keeps isolated observations visible across gaps, including zero", () => {
  expect(hasIsolatedPoint([0])).toBe(true);
  expect(hasIsolatedPoint([1, null, 2])).toBe(true);
  expect(hasIsolatedPoint([1, 2, null, 0, null])).toBe(true);
  expect(hasIsolatedPoint([1, 2, null, 3, 4])).toBe(false);
  expect(hasIsolatedPoint([null, null])).toBe(false);
});

it("requires two observations per line and keeps real zeroes and gaps", () => {
  const zero = { value: 0 },
    missing = { value: null };
  expect(trendHint([])).toBe("noSamples");
  expect(trendHint([[missing]])).toBe("noSamples");
  expect(
    trendHint([
      [zero, missing],
      [missing, zero],
    ]),
  ).toBe("singleDay");
  expect(trendHint([[zero, missing, zero]])).toBeNull();
  expect(trendHint([[missing], [zero, zero]])).toBeNull();
});

it("distinguishes unavailable platform data and failed samples", () => {
  const unsupported = {
    value: null,
    status: kpiStatusSchema.enum.platform_unavailable,
  };
  const failed = { value: null, status: kpiStatusSchema.enum.sync_failed };
  expect(trendHint([[unsupported]])).toBe("states.platform_unavailable");
  expect(trendHint([[unsupported, failed]])).toBe("states.sync_failed");
});
