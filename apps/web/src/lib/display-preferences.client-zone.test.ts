import { expect, it, vi } from "vitest";

const snapshots: Array<() => unknown> = [];
vi.mock("next-intl", () => ({ useLocale: () => "en-US" }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (
    _subscribe: unknown,
    getSnapshot: () => unknown,
    getServerSnapshot: () => unknown,
  ) => {
    snapshots.push(getSnapshot, getServerSnapshot);
    return getServerSnapshot();
  },
}));

import { useClientTimeZone } from "./display-preferences";

it("returns null until hydration finishes, then the browser time zone", () => {
  expect(useClientTimeZone()).toBeNull();
  expect(snapshots[0]?.()).toBe(
    Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  );
});
