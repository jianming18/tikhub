import {
  type OverviewData,
  type Platform,
  platformSchema,
  utcHourStart,
} from "@tikhub/shared";

export type TickerSnapshot = {
  socialAccountId: string;
  platform: Platform;
  hourStart: Date;
  views: bigint;
  collectedAt: Date;
};

const hourMs = 3_600_000;
const windowHours = 24;
const baselineHours = 2;
const platformKeys = platformSchema.options;

type RawBucket = {
  hour: Date;
  views: bigint | null;
  platforms: Record<Platform, bigint | null>;
};

type PlatformChange = { value: bigint | null; percent: number | null };

type CalculatedBucket = RawBucket & {
  newViews: bigint | null;
  changeValue: bigint | null;
  changePercent: number | null;
  platformNewViews: Record<Platform, bigint | null>;
  platformChanges: Record<Platform, PlatformChange>;
};

function number(value: bigint | null) {
  if (value === null) return null;
  if (!Number.isSafeInteger(Number(value)))
    throw new Error("Overview metric exceeds safe integer range");
  return Number(value);
}

function percent(diff: bigint | null, previous: bigint | null) {
  if (diff === null || previous === null || previous <= 0n) return null;
  return (Number(diff) / Number(previous)) * 100;
}

function difference(current: bigint | null, previous: bigint | null) {
  if (current === null || previous === null) return null;
  return current - previous;
}

function record<T>(value: (key: Platform) => T) {
  return Object.fromEntries(
    platformKeys.map((key) => [key, value(key)]),
  ) as Record<Platform, T>;
}

export function aggregateTicker(
  snapshots: TickerSnapshot[],
  now: Date,
  currentHourPending = false,
): OverviewData {
  const currentHour = utcHourStart(now);
  const windowStart = new Date(
    currentHour.getTime() - (windowHours - 1) * hourMs,
  );
  const firstHour = new Date(windowStart.getTime() - baselineHours * hourMs);
  const lastTime = currentHour.getTime();
  const relevant = snapshots.filter(
    (snapshot) => snapshot.hourStart.getTime() <= lastTime,
  );
  const updatedAt = relevant.reduce<Date | null>(
    (latest, snapshot) =>
      !latest || snapshot.collectedAt > latest ? snapshot.collectedAt : latest,
    null,
  );
  const accounts = new Map<
    string,
    { platform: Platform; snapshots: TickerSnapshot[]; cursor: number }
  >();
  for (const snapshot of relevant) {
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

  const raw: RawBucket[] = [];
  const current = new Map<string, TickerSnapshot>();
  for (let index = 0; index < windowHours + baselineHours; index++) {
    const hour = new Date(firstHour.getTime() + index * hourMs);
    let views = 0n;
    let totalAvailable = false;
    const platformViews = record(() => 0n);
    const platformAvailable = record(() => false);
    for (const [accountId, account] of accounts) {
      while (
        account.cursor < account.snapshots.length &&
        account.snapshots[account.cursor].hourStart.getTime() <= hour.getTime()
      ) {
        current.set(accountId, account.snapshots[account.cursor]);
        account.cursor++;
      }
      const sample = current.get(accountId);
      if (!sample) continue;
      totalAvailable = true;
      views += sample.views;
      platformViews[account.platform] += sample.views;
      platformAvailable[account.platform] = true;
    }
    raw.push({
      hour,
      views: totalAvailable ? views : null,
      platforms: record((key) =>
        platformAvailable[key] ? platformViews[key] : null,
      ),
    });
  }

  const calculated: CalculatedBucket[] = raw.map((bucket, index) => {
    const previous = raw[index - 1];
    const beforePrevious = raw[index - 2];
    const newViews = difference(bucket.views, previous?.views ?? null);
    const platformNewViews = record((key) =>
      difference(bucket.platforms[key], previous?.platforms[key] ?? null),
    );
    const previousNew = previous
      ? difference(previous.views, beforePrevious?.views ?? null)
      : null;
    const previousPlatformNew = record((key) =>
      previous
        ? difference(
            previous.platforms[key],
            beforePrevious?.platforms[key] ?? null,
          )
        : null,
    );
    const changeValue = difference(newViews, previousNew);
    return {
      ...bucket,
      newViews,
      changeValue,
      changePercent: percent(changeValue, previousNew),
      platformNewViews,
      platformChanges: record((key) => {
        const value = difference(
          platformNewViews[key],
          previousPlatformNew[key],
        );
        return { value, percent: percent(value, previousPlatformNew[key]) };
      }),
    };
  });

  const window = calculated.slice(baselineHours);
  const hours: OverviewData["hours"] = window.map((bucket) => ({
    hour: bucket.hour.toISOString(),
    current: bucket.hour.getTime() === currentHour.getTime(),
    views: number(bucket.views),
    newViews: number(bucket.newViews),
    change: {
      value: number(bucket.changeValue),
      percent: bucket.changePercent,
    },
    platforms: record((key) => ({
      views: number(bucket.platforms[key]),
      newViews: number(bucket.platformNewViews[key]),
    })),
  }));

  const totalNew = (pick: (bucket: CalculatedBucket) => bigint | null) => {
    let sum = 0n;
    let available = false;
    for (const bucket of window) {
      const value = pick(bucket);
      if (value === null) continue;
      available = true;
      sum += value;
    }
    return available ? sum : null;
  };
  const last = calculated.at(-1) as CalculatedBucket;
  const platformSummary = (key: Platform) => {
    const change = last.platformChanges[key];
    return {
      views: number(last.platforms[key]),
      newViews: number(last.platformNewViews[key]),
      change: { value: number(change.value), percent: change.percent },
      totalNewViews: number(totalNew((bucket) => bucket.platformNewViews[key])),
    };
  };

  return {
    hours,
    summary: {
      views: number(last.views),
      newViews: number(last.newViews),
      change: {
        value: number(last.changeValue),
        percent: last.changePercent,
      },
      totalNewViews: number(totalNew((bucket) => bucket.newViews)),
      updatedAt: updatedAt?.toISOString() ?? null,
      currentHourPending,
    },
    platforms: record(platformSummary),
  };
}
