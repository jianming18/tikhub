import { describe, expect, it } from "vitest";
import { utcDay } from "../insights.js";
import { hasScheduleOverlap, parsePublishSchedule } from "./publish-time.js";

describe("publication scheduling time", () => {
  it("uses the UTC date of the selected instant across local midnight and UTC midnight", () => {
    const early = parsePublishSchedule(
      "2026-12-15T18:50:00-05:00",
      "America/New_York",
    );
    const late = parsePublishSchedule(
      "2026-12-15T19:10:00-05:00",
      "America/New_York",
    );
    expect(early && utcDay(early)).toBe("2026-12-15");
    expect(late && utcDay(late)).toBe("2026-12-16");
  });

  it("rejects gaps, mismatched offsets and invalid IANA zones", () => {
    expect(
      parsePublishSchedule("2026-03-08T02:30:00-05:00", "America/New_York"),
    ).toBeNull();
    expect(
      parsePublishSchedule("2026-03-08T02:30:00-04:00", "America/New_York"),
    ).toBeNull();
    expect(
      parsePublishSchedule("2026-03-08T09:30:00-05:00", "America/New_York"),
    ).toBeNull();
    expect(
      parsePublishSchedule("2026-03-08T09:30:00Z", "Wrong/Zone"),
    ).toBeNull();
    expect(
      parsePublishSchedule("2026-03-08T09:30:00+05:00", "+05:00"),
    ).toBeNull();
  });

  it("warns for both explicitly selected offsets in a repeated local time", () => {
    const zone = "America/New_York";
    const first = parsePublishSchedule("2026-11-01T01:30:00-04:00", zone);
    const second = parsePublishSchedule("2026-11-01T01:30:00-05:00", zone);
    expect(first?.toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(second?.toISOString()).toBe("2026-11-01T06:30:00.000Z");
    expect(first && hasScheduleOverlap(first, zone)).toBe(true);
    expect(second && hasScheduleOverlap(second, zone)).toBe(true);
    expect(hasScheduleOverlap(new Date("2026-11-01T07:00:00Z"), zone)).toBe(
      false,
    );
  });
});
