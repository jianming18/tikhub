import type { OverviewData } from "@tikhub/shared";

export const HOUR_MS = 3_600_000;
const retryDelays = [30_000, 60_000, 120_000, 300_000] as const;
const settleDelays = [30_000, 60_000, 120_000] as const;

export function nextUtcHour(now: number) {
  return Math.floor(now / HOUR_MS) * HOUR_MS + HOUR_MS;
}

export function retryDelay(attempt: number) {
  return retryDelays[Math.min(attempt, retryDelays.length - 1)];
}

export function settleDelay(attempt: number) {
  return settleDelays[Math.min(attempt, settleDelays.length - 1)];
}

export function currentHourPending(data: OverviewData) {
  const current = data.hours.find((hour) => hour.current);
  if (!current || data.summary.views === null || !data.summary.updatedAt) {
    return false;
  }
  return Date.parse(data.summary.updatedAt) < Date.parse(current.hour);
}
