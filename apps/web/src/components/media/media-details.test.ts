import { describe, expect, it } from "vitest";
import {
  isSameScheduleSnapshot,
  scheduleSnapshotFromJob,
  scheduleValueFromSnapshot,
} from "./media-details";

describe("media schedule snapshot helpers", () => {
  it("falls back to display zone when scheduleTimeZone is null", () => {
    const snapshot = scheduleSnapshotFromJob(
      {
        scheduledAt: "2026-12-26T10:00:00.000Z",
        scheduleTimeZone: null,
        version: 1,
      },
      "Asia/Shanghai",
    );

    expect(snapshot).toEqual({
      scheduledAt: "2026-12-26T10:00:00.000Z",
      timeZone: "Asia/Shanghai",
      version: 1,
    });
    expect(scheduleValueFromSnapshot(snapshot)).toEqual({
      date: "2026-12-26",
      time: "18:00",
    });
  });

  it("detects remote version, time, or timezone updates", () => {
    const baseline = {
      scheduledAt: "2026-12-26T10:00:00.000Z",
      timeZone: "Asia/Shanghai",
      version: 1,
    };

    expect(isSameScheduleSnapshot(baseline, { ...baseline })).toBe(true);
    expect(isSameScheduleSnapshot(baseline, { ...baseline, version: 2 })).toBe(
      false,
    );
    expect(
      isSameScheduleSnapshot(baseline, {
        ...baseline,
        scheduledAt: "2026-12-26T12:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      isSameScheduleSnapshot(baseline, { ...baseline, timeZone: "UTC" }),
    ).toBe(false);
  });
});
