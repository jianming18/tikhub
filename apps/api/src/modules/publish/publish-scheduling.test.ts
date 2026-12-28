import { expect, it } from "vitest";
import { PublishSchedulingService } from "./publish-scheduling.service.js";

const scheduling = new PublishSchedulingService();

it("accepts now and near-future schedules but rejects past instants", () => {
  const now = new Date("2030-01-07T22:00:00Z");
  expect(() =>
    scheduling.assertScheduleLead(new Date(now.getTime() - 1), now),
  ).toThrow();
  scheduling.assertScheduleLead(now, now);
  scheduling.assertScheduleLead(new Date(now.getTime() + 1), now);
});
