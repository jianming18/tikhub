import { expect, it } from "vitest";
import { availabilityChange } from "./audit-availability";

it("reports only changed announcement switches and preserves disabled states", () => {
  const snapshot = { announcementEnabled: false };
  expect(availabilityChange("announcement.enabled", snapshot)).toBe(
    "announcementDisabled",
  );
  expect(availabilityChange("announcement.message", snapshot)).toBeNull();
  expect(availabilityChange("announcement.enabled", {})).toBeNull();
});
