import { TZDate, tz, tzScan } from "@date-fns/tz";
import { addDays, format, parseISO } from "date-fns";

export function parsePublishSchedule(input: string, timeZone: string) {
  if (!/^[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)*$/.test(timeZone))
    return null;
  try {
    const instant = parseISO(input);
    const localInput = parseISO(input.replace(/(?:Z|[+-]\d\d:\d\d)$/, "Z"));
    // An offset alone can denote a valid instant during a gap, but its wall time cannot round-trip.
    const localFormat = "yyyy-MM-dd'T'HH:mm:ss.SSS";
    if (
      format(instant, localFormat, { in: tz(timeZone) }) !==
      format(localInput, localFormat, { in: tz("UTC") })
    )
      return null;
    return instant;
  } catch {
    return null;
  }
}

export function hasScheduleOverlap(instant: Date, timeZone: string) {
  const utc = tz("UTC");
  const transitions = tzScan(timeZone, {
    start: addDays(instant, -2, { in: utc }),
    end: addDays(instant, 2, { in: utc }),
  });
  return transitions.some(({ date, change }) => {
    const distance = instant.getTime() - date.getTime();
    return (
      change < 0 && distance >= change * 60_000 && distance < -change * 60_000
    );
  });
}

export function zonedDay(date: Date, zone: string) {
  return format(date, "yyyy-MM-dd", { in: tz(zone) });
}

export function startOfZonedDay(day: string, zone: string) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(new TZDate(year, month - 1, date, zone).getTime());
}
