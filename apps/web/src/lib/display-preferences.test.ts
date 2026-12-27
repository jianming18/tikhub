import { expect, it, vi } from "vitest";
import { displayDates, useDisplayDates } from "./display-preferences";

vi.mock("next-intl", () => ({ useLocale: () => "en-US" }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: () => "Asia/Shanghai",
}));
it("uses the browser timezone for short dates and honors explicit overrides", () => {
  const { date, timestamp } = useDisplayDates();
  const instant = new Date("2026-03-01T18:00:00Z");
  const options = { month: "numeric", day: "numeric" } as const;
  expect(date(instant, options)).toBe("3/2");
  expect(timestamp(instant)).toContain("Mar 2, 2026");
  expect(date(instant, { ...options, timeZone: "UTC" })).toBe("3/1");
});
it("formats explicit timezone and locale", () => {
  const instant = new Date("2026-03-01T18:00:00Z");
  expect(displayDates("en", "UTC").date(instant)).toBe("Mar 1, 2026");
  expect(displayDates("zh", "Asia/Shanghai").date(instant)).toContain("3月2日");
  expect(useDisplayDates().date(instant)).toContain("Mar 2, 2026");
});
