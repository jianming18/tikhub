export const HOUR_MS = 3_600_000;
const retryDelays = [30_000, 60_000, 120_000, 300_000] as const;

export function nextUtcHour(now: number) {
  return Math.floor(now / HOUR_MS) * HOUR_MS + HOUR_MS;
}

export function retryDelay(attempt: number) {
  return retryDelays[Math.min(attempt, retryDelays.length - 1)];
}
