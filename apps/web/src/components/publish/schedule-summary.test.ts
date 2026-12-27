import { platformSchema } from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import { newRow } from "./publish-editor-model";
import { batchSchedules, commonSchedule } from "./schedule-summary";

const accounts = [
  { id: "a", platform: platformSchema.enum.tiktok },
  { id: "b", platform: platformSchema.enum.youtube },
];
describe("schedule summaries", () => {
  it("distinguishes immediate targets, mixed times and equivalent offsets", () => {
    const utc = { scheduledAt: "2026-03-14T16:30:00Z" };
    const local = { scheduledAt: "2026-03-15T00:30:00+08:00" };
    expect(commonSchedule([utc, local])).toBe(utc.scheduledAt);
    expect(commonSchedule([utc, { scheduledAt: null }])).toBeUndefined();
    expect(commonSchedule([{ scheduledAt: null }])).toBeNull();
  });
  it("keeps a partial schedule distinct from an immediate post", () => {
    const { form } = newRow("media");
    form.accountIds = ["a", "b"];
    form.overrides[platformSchema.enum.youtube] = {
      timing: { timing: "scheduled", date: { date: null, time: "12:00" } },
    };
    expect(batchSchedules(form, accounts)).toBeUndefined();
    form.overrides[platformSchema.enum.youtube] = {
      timing: {
        timing: "scheduled",
        date: { date: "2026-03-14", time: "12:00" },
      },
    };
    expect(batchSchedules(form, accounts)).toEqual([
      { scheduledAt: null },
      { scheduledAt: "2026-03-14T12:00:00.000Z" },
    ]);
  });
});
