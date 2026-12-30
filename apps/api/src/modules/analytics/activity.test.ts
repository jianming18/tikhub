import { expect, it } from "vitest";
import { publicationHours } from "./activity.js";

it("merges repeated local hours and leaves uncovered weekdays empty", () => {
  const window = { from: "2026-11-01", to: "2026-11-02" };
  const result = publicationHours(
    ["05", "06", "07", "08"].map((h) => new Date(`${window.from}T${h}:30Z`)),
    window,
    "America/New_York",
  );
  expect(result?.slots.find((s) => s.hour === 1)).toMatchObject({
    day: 6,
    count: 2,
  });
  expect(result?.sampleCount).toBe(4);
  expect(result?.days[6].slice(0, 4)).toEqual([0, 50, 25, 25]);
  expect(result?.days[5][20]).toBe(0);
  expect(result?.days[0][0]).toBeNull();
  expect(publicationHours([], window, "UTC")).toBeUndefined();
});
it("distinguishes a skipped spring hour from a real zero", () => {
  const result = publicationHours(
    [new Date("2026-03-08T07:15Z")],
    { from: "2026-03-08", to: "2026-03-09" },
    "America/New_York",
  );
  expect(result?.days[6].slice(1, 4)).toEqual([0, null, 100]);
});
