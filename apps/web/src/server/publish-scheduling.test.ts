import { expect, it } from "vitest";
import { assertScheduleLead } from "./publish-scheduling";

it("accepts now and near-future schedules but rejects past instants", () => {
  const now = new Date("2030-01-07T22:00:00Z");
  expect(() => assertScheduleLead(new Date(now.getTime() - 1), now)).toThrow();
  assertScheduleLead(now, now);
  assertScheduleLead(new Date(now.getTime() + 1), now);
});
