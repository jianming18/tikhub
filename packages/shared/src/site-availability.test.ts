import { describe, expect, it } from "vitest";
import {
  activeSiteStatus,
  defaultSiteAvailability,
  siteAvailabilityInputSchema,
  siteAvailabilitySchema,
  siteAvailabilityWriteSchema,
  updateSiteAvailability,
} from "./site-availability.js";

const startsAt = "2026-12-15T10:00:00.000Z";
const endsAt = "2026-12-15T11:00:00.000Z";
const message = { zh: "公告" };
const input = siteAvailabilityInputSchema.parse({
  announcement: { enabled: true, level: "notice", message, startsAt, endsAt },
});

describe("site availability", () => {
  it("uses an inclusive start, exclusive end and ignores disabled or missing announcements", () => {
    const { value } = updateSiteAvailability(defaultSiteAvailability, input);
    expect(
      activeSiteStatus(value, new Date("2026-12-15T09:59:59.999Z"))
        .announcement,
    ).toBeNull();
    expect(
      activeSiteStatus(value, new Date(startsAt)).announcement,
    ).toMatchObject({ version: 1, message });
    expect(activeSiteStatus(value, new Date(endsAt)).announcement).toBeNull();
    expect(activeSiteStatus(defaultSiteAvailability).announcement).toBeNull();
  });

  it("normalizes timestamps, requires Chinese and rejects inverted windows", () => {
    const announcement = {
      ...input.announcement,
      startsAt: "2026-12-15T18:00:00+08:00",
    };
    expect(
      siteAvailabilityInputSchema.parse({ ...input, announcement }).announcement
        .startsAt,
    ).toBe(startsAt);
    expect(
      siteAvailabilityInputSchema.safeParse({
        ...input,
        announcement: { ...announcement, message: { ...message, zh: " " } },
      }).success,
    ).toBe(false);
    expect(
      siteAvailabilityInputSchema.safeParse({
        ...input,
        announcement: { ...announcement, endsAt: startsAt },
      }).success,
    ).toBe(false);
  });

  it("accepts Chinese only and rejects removed English fields", () => {
    expect(
      siteAvailabilityWriteSchema.safeParse({
        announcement: {
          ...input.announcement,
          message: { zh: "新公告", en: "Notice" },
        },
        expectedUpdatedAt: null,
      }).success,
    ).toBe(false);
    const draft = siteAvailabilityWriteSchema.parse({
      announcement: { ...input.announcement, message: { zh: "新公告" } },
      expectedUpdatedAt: null,
    });
    const first = updateSiteAvailability(defaultSiteAvailability, input);
    const { value } = updateSiteAvailability(first.value, draft);
    expect(value.announcement.message).toEqual({ zh: "新公告" });
    expect(updateSiteAvailability(value, draft).changedFields).toEqual([]);
  });

  it("ignores legacy settings on read but rejects them on write", () => {
    const legacy = { maintenance: { enabled: true, message } };
    expect(
      siteAvailabilitySchema.parse({ ...defaultSiteAvailability, ...legacy }),
    ).toEqual(defaultSiteAvailability);
    expect(
      siteAvailabilityWriteSchema.safeParse({
        ...input,
        ...legacy,
        expectedUpdatedAt: null,
      }).success,
    ).toBe(false);
  });

  it("requires the last read version and advances it even when the clock stalls", () => {
    expect(siteAvailabilityWriteSchema.safeParse(input).success).toBe(false);
    const initial = siteAvailabilityWriteSchema.parse({
      ...input,
      expectedUpdatedAt: null,
    });
    const first = updateSiteAvailability(
      defaultSiteAvailability,
      initial,
      new Date(startsAt),
    );
    const next = updateSiteAvailability(
      first.value,
      { announcement: { ...input.announcement, enabled: false } },
      new Date(startsAt),
    );
    expect(next.value.updatedAt).toBe(
      new Date(Date.parse(startsAt) + 1).toISOString(),
    );
    expect(next.value.announcement.version).toBe(
      first.value.announcement.version + 1,
    );
  });
  it("preserves version and timestamp on unchanged updates", () => {
    const first = updateSiteAvailability(
      defaultSiteAvailability,
      input,
      new Date(startsAt),
    );
    expect(
      updateSiteAvailability(first.value, input, new Date(endsAt)),
    ).toEqual({ value: first.value, changedFields: [] });
  });
});
