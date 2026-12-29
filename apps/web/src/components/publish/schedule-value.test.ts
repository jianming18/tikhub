import { describe, expect, it } from "vitest";
import {
  isSameScheduleSnapshot,
  resolveScheduleValue,
  scheduledIso,
  scheduleSnapshotFromJob,
  scheduleValueFromSnapshot,
} from "./schedule-value";

describe("schedule value conversions", () => {
  it("reads the wall clock in the given zone", () => {
    expect(
      scheduledIso({ date: "2026-12-26", time: "18:00" }, "Asia/Shanghai"),
    ).toBe("2026-12-26T18:00:00.000+08:00");
    expect(scheduledIso({ date: "2026-12-26", time: "10:00" }, "UTC")).toBe(
      "2026-12-26T10:00:00.000Z",
    );
  });

  it("resolves an ordinary zone wall clock to its instant", () => {
    const resolved = resolveScheduleValue(
      { date: "2026-12-26", time: "18:00" },
      "Asia/Shanghai",
    );
    expect(resolved.kind).toBe("valid");
    if (resolved.kind === "valid")
      expect(resolved.instant.toISOString()).toBe("2026-12-26T10:00:00.000Z");
  });

  it("reports incomplete, gap, and overlap wall clocks without an instant", () => {
    expect(scheduledIso({ date: null, time: "10:00" }, "UTC")).toBeNull();
    expect(scheduledIso({ date: "2026-12-26", time: "" }, "UTC")).toBeNull();
    expect(
      resolveScheduleValue(
        { date: "2026-03-08", time: "02:30" },
        "America/New_York",
      ).kind,
    ).toBe("gap");
    expect(
      scheduledIso({ date: "2026-03-08", time: "02:30" }, "America/New_York"),
    ).toBeNull();
    expect(
      resolveScheduleValue(
        { date: "2026-11-01", time: "01:30" },
        "America/New_York",
      ).kind,
    ).toBe("overlap");
    expect(
      scheduledIso({ date: "2026-11-01", time: "01:30" }, "America/New_York"),
    ).toBeNull();
  });
});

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
