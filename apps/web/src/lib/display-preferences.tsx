"use client";

import { useLocale } from "next-intl";
import { useSyncExternalStore } from "react";

const subscribeNoop = () => () => {};
const getClientTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const getServerTimeZone = () => "UTC";
const getServerClientTimeZone = () => null;

export function useDisplayDates() {
  const locale = useLocale();
  const browserZone = useSyncExternalStore(
    subscribeNoop,
    getClientTimeZone,
    getServerTimeZone,
  );
  return displayDates(locale, browserZone);
}

// The browser time zone once hydration has finished; null on the server and
// during hydration. A query keyed by the zone waits for this, so it does not
// fire with the server's UTC zone and get replaced right after hydration.
export function useClientTimeZone(): string | null {
  return useSyncExternalStore(
    subscribeNoop,
    getClientTimeZone,
    getServerClientTimeZone,
  );
}

export function displayDates(locale: string, displayTimezone: string | null) {
  const zone =
    displayTimezone ??
    Intl.DateTimeFormat().resolvedOptions().timeZone ??
    "UTC";
  function date(value: Date, options?: Intl.DateTimeFormatOptions) {
    const timeZone = options?.timeZone ?? zone;
    return new Intl.DateTimeFormat(locale, {
      ...(options ?? { dateStyle: "medium" }),
      timeZone,
    }).format(value);
  }
  function timestamp(value: string | Date) {
    const instant = new Date(value);
    const clock = new Intl.DateTimeFormat(locale, {
      timeStyle: "short",
      timeZone: zone,
    });
    return `${date(instant)} ${clock.format(instant)}`;
  }
  return { zone, date, timestamp };
}
