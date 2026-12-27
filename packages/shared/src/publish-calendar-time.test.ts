import { describe, expect, it } from "vitest";
import { publishCalendarQuerySchema } from "./publish-calendar.js";
import {
  calendarMonth,
  calendarQuotaDiffers,
  nextCalendarDate,
  resolveCalendarTime,
} from "./publish-calendar-time.js";

const zone = "America/New_York";

describe("publish calendar time", () => {
  it("marks the quota only when the UTC date differs from the displayed local date", () => {
    expect(
      calendarQuotaDiffers(
        new Date("2026-12-16T00:10:00Z"),
        zone,
        "2026-12-16",
      ),
    ).toBe(true);
    expect(
      calendarQuotaDiffers(
        new Date("2026-12-16T05:10:00Z"),
        zone,
        "2026-12-16",
      ),
    ).toBe(false);
    expect(
      calendarQuotaDiffers(new Date("2026-12-16T00:10:00Z"), zone, null),
    ).toBe(false);
  });

  it("rejects a gap and a repeated hour while preserving the offset of a unique choice", () => {
    expect(resolveCalendarTime("2026-03-08", "02:30", zone).kind).toBe("gap");
    expect(resolveCalendarTime("2026-11-01", "01:30", zone).kind).toBe(
      "overlap",
    );
    expect(resolveCalendarTime("2026-11-01", "02:30", zone)).toMatchObject({
      kind: "valid",
      scheduledAt: "2026-11-01T02:30:00.000-05:00",
    });
    expect(
      resolveCalendarTime("2026-04-05", "01:45", "Australia/Lord_Howe").kind,
    ).toBe("overlap");
  });

  it("normalizes the range and account aliases, rejecting inconsistent ranges", () => {
    const start = "2026-12-01T00:00:00Z";
    const end = "2026-12-08T00:00:00Z";
    expect(
      publishCalendarQuerySchema.parse({ start, end, accountId: "account" }),
    ).toMatchObject({
      from: start,
      to: end,
      socialAccountId: "account",
      page: 1,
    });
    expect(
      publishCalendarQuerySchema.safeParse({ start, end, from: end }).success,
    ).toBe(false);
    expect(
      publishCalendarQuerySchema.safeParse({ from: end, to: start }).success,
    ).toBe(false);
  });
});

it("covers the entire displayed month grid in the display zone", () => {
  const month = calendarMonth(
    new Date("2030-03-15T12:00:00Z"),
    "America/New_York",
  );
  expect(month.month).toBe("2030-03");
  expect(month.days[0]).toBe("2030-02-25");
  expect(month.days.at(-1)).toBe("2030-03-31");
  expect(month.from).toBe("2030-02-25T05:00:00.000Z");
  expect(month.to).toBe("2030-04-01T04:00:00.000Z");
});

it("advances to the next local calendar day across a DST spring-forward", () => {
  // 2026-03-07 23:59:30 EST in America/New_York (+24h UTC would jump to 2026-03-09).
  expect(nextCalendarDate(new Date("2026-03-08T04:59:30Z"), zone)).toBe(
    "2026-03-08",
  );
  // 2026-11-01 23:59:30 EST in America/New_York.
  expect(nextCalendarDate(new Date("2026-11-02T04:59:30Z"), zone)).toBe(
    "2026-11-02",
  );
});
