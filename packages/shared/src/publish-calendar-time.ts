import { tz, tzOffset, tzScan } from "@date-fns/tz";
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { z } from "zod";

export function calendarDate(instant: Date, zone: string) {
  return format(instant, "yyyy-MM-dd", { in: tz(zone) });
}

export function nextCalendarDate(instant: Date, zone: string) {
  return calendarDate(addDays(instant, 1, { in: tz(zone) }), zone);
}

export function calendarMonth(instant: Date, zone: string, shift = 0) {
  const inZone = tz(zone);
  const month = addMonths(startOfMonth(instant, { in: inZone }), shift);
  const next = addMonths(month, 1);
  const first = startOfWeek(month, { in: inZone, weekStartsOn: 1 });
  const last = startOfWeek(addDays(next, -1), { in: inZone, weekStartsOn: 1 });
  const end = addDays(last, 7);
  const days = Array.from(
    { length: differenceInCalendarDays(end, first) },
    (_, index) => calendarDate(addDays(first, index), zone),
  );
  return {
    days,
    from: new Date(first).toISOString(),
    to: new Date(end).toISOString(),
    month: calendarDate(month, zone).slice(0, 7),
    focus: new Date(addMonths(instant, shift, { in: inZone })).toISOString(),
  };
}

export function calendarClock(instant: Date, zone: string) {
  return format(instant, "HH:mm", { in: tz(zone) });
}

const wallDate = z.iso.date();
const wallTime = z.iso.time({ precision: -1 });
const minuteMs = 60_000;

export function resolveCalendarTime(
  date: string | null,
  time: string,
  zone: string,
) {
  if (!wallDate.safeParse(date).success || !wallTime.safeParse(time).success)
    return { kind: "incomplete" } as const;

  const label = `${date}T${time}`;
  const wall = parseISO(`${label}:00Z`);
  const from = addDays(wall, -2, { in: tz("UTC") });
  const to = addDays(wall, 2, { in: tz("UTC") });
  // Try each nearby offset and keep only instants that round-trip to the selected wall time.
  const offsets = new Set([
    tzOffset(zone, from),
    ...tzScan(zone, { start: from, end: to }).map(({ offset }) => offset),
  ]);
  const matches = [...offsets]
    .map((offset) => new Date(wall.getTime() - offset * minuteMs))
    .filter(
      (instant) =>
        format(instant, "yyyy-MM-dd'T'HH:mm", { in: tz(zone) }) === label,
    );
  const [instant] = matches;
  if (!instant) return { kind: "gap" } as const;
  if (matches.length > 1) return { kind: "overlap" } as const;
  return {
    kind: "valid",
    instant,
    scheduledAt: calendarOffsetTime(instant, zone),
  } as const;
}

export function calendarOffsetTime(instant: Date, zone: string) {
  return format(instant, "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", { in: tz(zone) });
}

export function calendarQuotaDiffers(
  instant: Date,
  zone: string,
  quotaUtcDate: string | null,
) {
  return quotaUtcDate !== null && calendarDate(instant, zone) !== quotaUtcDate;
}
