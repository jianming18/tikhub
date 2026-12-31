import {
  buildMinuteSeries,
  type OverviewData,
  type OverviewHourBoundary,
  overviewDefaultZone,
  overviewWindow,
  type Platform,
  platformSchema,
} from "@tikhub/shared";

export type TickerSnapshot = {
  socialAccountId: string;
  platform: Platform;
  hourStart: Date;
  views: bigint;
  collectedAt: Date;
};

const hourMs = 3_600_000;
const platformKeys = platformSchema.options;

type Boundary = {
  hour: Date;
  total: number | null;
  platforms: Record<Platform, number | null>;
};

function number(value: bigint | null) {
  if (value === null) return null;
  if (!Number.isSafeInteger(Number(value)))
    throw new Error("Overview metric exceeds safe integer range");
  return Number(value);
}

function difference(current: number | null, previous: number | null) {
  if (current === null || previous === null) return null;
  return current - previous;
}

function percent(diff: number | null, previous: number | null) {
  if (diff === null || previous === null || previous <= 0) return null;
  return (diff / previous) * 100;
}

function record<T>(value: (key: Platform) => T) {
  return Object.fromEntries(
    platformKeys.map((key) => [key, value(key)]),
  ) as Record<Platform, T>;
}

function sumAvailable(values: Array<number | null>) {
  let sum = 0;
  let available = false;
  for (const value of values) {
    if (value === null) continue;
    available = true;
    sum += value;
  }
  return available ? sum : null;
}

export function aggregateTicker(
  snapshots: TickerSnapshot[],
  now: Date,
  currentHourPending = false,
  zone = overviewDefaultZone,
): OverviewData {
  const window = overviewWindow(now, zone);
  const { day, dayStart, dayEnd, lastBoundary, firstHour } = window;
  const lastTime = lastBoundary.getTime();
  const firstTime = firstHour.getTime();
  const relevant = snapshots.filter(
    (snapshot) => snapshot.hourStart.getTime() <= lastTime,
  );
  const updatedAt = relevant.reduce<Date | null>(
    (latest, snapshot) =>
      !latest || snapshot.collectedAt > latest ? snapshot.collectedAt : latest,
    null,
  );
  const snapshotHours = new Set<number>();
  const accounts = new Map<
    string,
    { platform: Platform; snapshots: TickerSnapshot[]; cursor: number }
  >();
  for (const snapshot of relevant) {
    snapshotHours.add(snapshot.hourStart.getTime());
    const existing = accounts.get(snapshot.socialAccountId);
    if (existing) existing.snapshots.push(snapshot);
    else
      accounts.set(snapshot.socialAccountId, {
        platform: snapshot.platform,
        snapshots: [snapshot],
        cursor: 0,
      });
  }
  for (const account of accounts.values())
    account.snapshots.sort(
      (a, b) => a.hourStart.getTime() - b.hourStart.getTime(),
    );

  const boundaries: Boundary[] = [];
  const current = new Map<string, TickerSnapshot>();
  for (let hour = firstTime; hour <= lastTime; hour += hourMs) {
    let views = 0n;
    let totalAvailable = false;
    const platformViews = record(() => 0n);
    const platformAvailable = record(() => false);
    const hourPresent = snapshotHours.has(hour);
    for (const [accountId, account] of accounts) {
      while (
        account.cursor < account.snapshots.length &&
        account.snapshots[account.cursor].hourStart.getTime() <= hour
      ) {
        current.set(accountId, account.snapshots[account.cursor]);
        account.cursor++;
      }
      if (!hourPresent) continue;
      const sample = current.get(accountId);
      if (!sample) continue;
      totalAvailable = true;
      views += sample.views;
      platformViews[account.platform] += sample.views;
      platformAvailable[account.platform] = true;
    }
    boundaries.push({
      hour: new Date(hour),
      total: hourPresent ? number(totalAvailable ? views : null) : null,
      platforms: record((key) =>
        hourPresent && platformAvailable[key]
          ? number(platformViews[key])
          : null,
      ),
    });
  }

  const firstHourMs = firstHour.getTime();
  const boundaryAt = (hourMsValue: number) => {
    const index = (hourMsValue - firstHourMs) / hourMs;
    return boundaries[index];
  };
  const hourSummary = (hourMsValue: number): OverviewHourBoundary => {
    const currentBoundary = boundaryAt(hourMsValue);
    const previous = boundaryAt(hourMsValue - hourMs);
    const beforePrevious = boundaryAt(hourMsValue - 2 * hourMs);
    const newViews = difference(currentBoundary.total, previous?.total ?? null);
    const previousNew = previous
      ? difference(previous.total, beforePrevious?.total ?? null)
      : null;
    const changeValue = difference(newViews, previousNew);
    return {
      hour: new Date(hourMsValue).toISOString(),
      views: currentBoundary.total,
      newViews,
      change: {
        value: changeValue,
        percent: percent(changeValue, previousNew),
      },
      platforms: record((key) => ({
        views: currentBoundary.platforms[key],
        newViews: difference(
          currentBoundary.platforms[key],
          previous?.platforms[key] ?? null,
        ),
      })),
    };
  };

  const hours: OverviewHourBoundary[] = [];
  const startHour = Math.ceil(dayStart.getTime() / hourMs) * hourMs;
  const endHour = Math.min(lastTime, dayEnd.getTime());
  for (let hour = startHour; hour <= endHour; hour += hourMs) {
    const summary = hourSummary(hour);
    if (summary.views !== null) hours.push(summary);
  }

  const { minutes } = buildMinuteSeries({
    now,
    zone,
    hourly: boundaries.map((boundary) => ({
      hour: boundary.hour,
      views: boundary.total,
    })),
  });

  const latestHour = hours.at(-1) ?? null;
  const lastHourMs = latestHour ? Date.parse(latestHour.hour) : null;
  const lastMinute =
    (lastHourMs !== null
      ? minutes.find((item) => item.time === latestHour?.hour)
      : undefined) ??
    [...minutes].reverse().find((item) => item.views !== null) ??
    null;
  const latestBoundary =
    lastHourMs !== null ? boundaryAt(lastHourMs) : undefined;
  const previousBoundary =
    lastHourMs !== null ? boundaryAt(lastHourMs - hourMs) : undefined;
  const beforePreviousBoundary =
    lastHourMs !== null ? boundaryAt(lastHourMs - 2 * hourMs) : undefined;
  const platformSummary = (key: Platform) => {
    const platformNewViews = latestBoundary
      ? difference(
          latestBoundary.platforms[key],
          previousBoundary?.platforms[key] ?? null,
        )
      : null;
    const previousPlatformNew =
      previousBoundary && beforePreviousBoundary
        ? difference(
            previousBoundary.platforms[key],
            beforePreviousBoundary.platforms[key],
          )
        : null;
    const changeValue = difference(platformNewViews, previousPlatformNew);
    return {
      views: latestBoundary?.platforms[key] ?? null,
      newViews: platformNewViews,
      change: {
        value: changeValue,
        percent: percent(changeValue, previousPlatformNew),
      },
      totalNewViews: sumAvailable(
        hours.map((entry) => entry.platforms[key].newViews),
      ),
    };
  };

  return {
    day,
    minutes,
    hours,
    summary: {
      views: lastMinute?.views ?? null,
      newViews: lastMinute?.newViews ?? null,
      changePercent: lastMinute?.changePercent ?? null,
      totalNewViews: sumAvailable(hours.map((entry) => entry.newViews)),
      updatedAt: updatedAt?.toISOString() ?? null,
      currentHourPending,
    },
    platforms: record(platformSummary),
  };
}
