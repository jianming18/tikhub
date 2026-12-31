import { tzOffset } from "@date-fns/tz";
import { shiftDay, utcHourStart } from "./insights.js";
import type { OverviewData, OverviewDay, OverviewMinute } from "./overview.js";
import { calendarDate } from "./publish-calendar-time.js";

const minuteMs = 60_000;
const hourMs = 3_600_000;
export const overviewBaselineHours = 2;
export const overviewMinuteCount = 1441;

export type OverviewWindow = {
  day: OverviewDay;
  dayStart: Date;
  dayEnd: Date;
  lastBoundary: Date;
  firstHour: Date;
};

export type OverviewHourlyValue = {
  hour: Date | string;
  views: number | null;
};

export type MinuteSeriesInput = {
  now: Date;
  zone: string;
  hourly: OverviewHourlyValue[];
};

export type MinuteSeries = {
  day: OverviewDay;
  minutes: OverviewMinute[];
};

function wallFormatter(zone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function wallLabel(instant: Date, formatter: Intl.DateTimeFormat) {
  const parts = formatter.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}

function wallClockToInstant(
  date: string,
  hour: number,
  minute: number,
  zone: string,
  formatter: Intl.DateTimeFormat,
) {
  const [year, month, day] = date.split("-").map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const label = `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const dayMs = 86_400_000;
  const offsets = [
    ...new Set([
      tzOffset(zone, new Date(guess - 2 * dayMs)),
      tzOffset(zone, new Date(guess)),
      tzOffset(zone, new Date(guess + 2 * dayMs)),
    ]),
  ];
  const matches = offsets
    .map((offset) => new Date(guess - offset * minuteMs))
    .filter((instant) => wallLabel(instant, formatter) === label)
    .sort((a, b) => a.getTime() - b.getTime());
  if (matches.length > 0) return matches[0];
  // Nonexistent wall time in a spring-forward gap: clamp to the transition instant.
  const candidates = offsets.map((offset) => guess - offset * minuteMs);
  const afterOffset = tzOffset(zone, new Date(Math.max(...candidates)));
  let low = Math.floor(Math.min(...candidates) / minuteMs);
  let high = Math.floor(Math.max(...candidates) / minuteMs);
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (tzOffset(zone, new Date(middle * minuteMs)) === afterOffset)
      high = middle;
    else low = middle + 1;
  }
  return new Date(low * minuteMs);
}

function zonedMidnight(date: string, zone: string) {
  return wallClockToInstant(date, 0, 0, zone, wallFormatter(zone));
}

export function overviewWindow(now: Date, zone: string): OverviewWindow {
  const shown = new Date(now.getTime() - hourMs);
  const date = calendarDate(shown, zone);
  const dayStart = zonedMidnight(date, zone);
  const dayEnd = zonedMidnight(shiftDay(date, 1), zone);
  const lastBoundary = utcHourStart(now);
  const firstHour = new Date(
    utcHourStart(dayStart).getTime() - overviewBaselineHours * hourMs,
  );
  return {
    day: {
      date,
      zone,
      start: dayStart.toISOString(),
      end: dayEnd.toISOString(),
    },
    dayStart,
    dayEnd,
    lastBoundary,
    firstHour,
  };
}

function wallMinuteInstant(
  date: string,
  minutes: number,
  zone: string,
  dayStart: Date,
  dayEnd: Date,
  uniform: boolean,
  formatter: Intl.DateTimeFormat | null,
) {
  if (uniform) return new Date(dayStart.getTime() + minutes * minuteMs);
  if (minutes === 0) return dayStart;
  if (minutes === overviewMinuteCount - 1) return dayEnd;
  return wallClockToInstant(
    date,
    Math.floor(minutes / 60),
    minutes % 60,
    zone,
    formatter as Intl.DateTimeFormat,
  );
}

function hashWeight(hourStartMs: number, minute: number) {
  let hash = 0x811c9dc5;
  hash = Math.imul(hash ^ (hourStartMs >>> 0), 0x01000193);
  hash = Math.imul(
    hash ^ (Math.floor(hourStartMs / 0x100000000) >>> 0),
    0x01000193,
  );
  hash = Math.imul(hash ^ minute, 0x01000193);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return BigInt((hash >>> 0) + 1);
}

function distributeIncrements(hourStartMs: number, delta: number) {
  if (delta === 0) return Array.from({ length: 60 }, () => 0);
  const weights = Array.from({ length: 60 }, (_, minute) =>
    hashWeight(hourStartMs, minute),
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0n);
  const absolute = BigInt(Math.abs(delta));
  const base = weights.map((weight) => (absolute * weight) / total);
  const remainder = absolute - base.reduce((sum, value) => sum + value, 0n);
  const order = weights
    .map((weight, index) => ({
      index,
      rest: (absolute * weight) % total,
    }))
    .sort((a, b) =>
      a.rest === b.rest ? a.index - b.index : a.rest > b.rest ? -1 : 1,
    );
  for (let index = 0; index < Number(remainder); index++)
    base[order[index].index] += 1n;
  const sign = delta > 0 ? 1 : -1;
  return base.map((value) => sign * Number(value));
}

export function buildMinuteSeries({
  now,
  zone,
  hourly,
}: MinuteSeriesInput): MinuteSeries {
  const window = overviewWindow(now, zone);
  const { day, dayStart, dayEnd, lastBoundary } = window;
  const lastMs = lastBoundary.getTime();
  const boundary = new Map<number, number | null>();
  for (const item of hourly) {
    const time =
      item.hour instanceof Date ? item.hour.getTime() : Date.parse(item.hour);
    if (!Number.isFinite(time)) continue;
    boundary.set(utcHourStart(new Date(time)).getTime(), item.views);
  }
  const floorDayHour = utcHourStart(dayStart).getTime();
  const dayDataEnd = Math.min(lastMs, dayEnd.getTime());
  let hasDayData = false;
  for (let hour = floorDayHour; hour <= dayDataEnd; hour += hourMs) {
    if (boundary.get(hour) != null) {
      hasDayData = true;
      break;
    }
  }
  const incrementsByHour = new Map<number, number[]>();
  const cumulativeAt = (timeMs: number): number | null => {
    if (!hasDayData || timeMs > lastMs) return null;
    const hour = Math.floor(timeMs / hourMs) * hourMs;
    if (hour === lastMs) return boundary.get(hour) ?? null;
    const minuteOffset = Math.floor((timeMs - hour) / minuteMs);
    const start = boundary.get(hour) ?? null;
    if (start === null) return 0;
    const end = boundary.get(hour + hourMs) ?? null;
    if (end === null) {
      if (hour + hourMs === lastMs) return minuteOffset === 0 ? start : null;
      return start;
    }
    if (minuteOffset === 0) return start;
    let increments = incrementsByHour.get(hour);
    if (!increments) {
      increments = distributeIncrements(hour, end - start);
      incrementsByHour.set(hour, increments);
    }
    let value = start;
    for (let index = 0; index < minuteOffset; index++)
      value += increments[index];
    return value;
  };

  const uniform = dayEnd.getTime() - dayStart.getTime() === 24 * hourMs;
  const formatter = uniform ? null : wallFormatter(zone);
  const minutes: OverviewMinute[] = [];
  for (let index = 0; index < overviewMinuteCount; index++) {
    const time = wallMinuteInstant(
      day.date,
      index,
      zone,
      dayStart,
      dayEnd,
      uniform,
      formatter,
    );
    const timeMs = time.getTime();
    const current = cumulativeAt(timeMs);
    const previous = cumulativeAt(timeMs - minuteMs);
    if (current === null || previous === null) {
      minutes.push({
        time: time.toISOString(),
        views: null,
        newViews: null,
        changePercent: null,
      });
      continue;
    }
    const newViews = current - previous;
    minutes.push({
      time: time.toISOString(),
      views: current,
      newViews,
      changePercent: previous > 0 ? (newViews / previous) * 100 : null,
    });
  }
  return { day, minutes };
}

export function emptyOverviewData(now: Date, zone: string): OverviewData {
  const { day, minutes } = buildMinuteSeries({ now, zone, hourly: [] });
  const emptyChange = () => ({ value: null, percent: null });
  return {
    day,
    minutes,
    hours: [],
    summary: {
      views: null,
      newViews: null,
      changePercent: null,
      totalNewViews: null,
      updatedAt: null,
      currentHourPending: false,
    },
    platforms: {
      tiktok: {
        views: null,
        newViews: null,
        change: emptyChange(),
        totalNewViews: null,
      },
      youtube: {
        views: null,
        newViews: null,
        change: emptyChange(),
        totalNewViews: null,
      },
    },
  };
}
