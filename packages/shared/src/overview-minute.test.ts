import { describe, expect, it } from "vitest";
import {
  buildMinuteSeries,
  emptyOverviewData,
  type OverviewHourlyValue,
  type OverviewMinute,
  overviewMinuteCount,
  overviewSchema,
  overviewWindow,
} from "./index.js";

const hourMs = 3_600_000;

function boundariesFor(
  now: Date,
  zone: string,
  values: (hour: Date) => number | null,
): OverviewHourlyValue[] {
  const window = overviewWindow(now, zone);
  const result: OverviewHourlyValue[] = [];
  for (
    let time = window.firstHour.getTime();
    time <= window.lastBoundary.getTime();
    time += hourMs
  )
    result.push({ hour: new Date(time), views: values(new Date(time)) });
  return result;
}

function required(value: number | null) {
  if (value === null) throw new Error("Expected numeric value");
  return value;
}

function minuteAt(minutes: OverviewMinute[], iso: string) {
  const minute = minutes.find((item) => item.time === iso);
  if (!minute) throw new Error(`Missing minute ${iso}`);
  return minute;
}

function minutesBetween(minutes: OverviewMinute[], from: string, to: string) {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  return minutes.filter((item) => {
    const time = Date.parse(item.time);
    return time >= fromMs && time <= toMs;
  });
}

function expectPercentFormula(minutes: OverviewMinute[]) {
  for (let index = 1; index < minutes.length; index++) {
    const previous = minutes[index - 1];
    const current = minutes[index];
    if (
      current.views === null ||
      current.newViews === null ||
      previous.views === null
    )
      continue;
    expect(current.newViews).toBe(current.views - previous.views);
    if (previous.views > 0)
      expect(current.changePercent).toBeCloseTo(
        (current.newViews / previous.views) * 100,
        10,
      );
    else expect(current.changePercent).toBeNull();
  }
}

describe("minute interpolation", () => {
  it("is deterministic for repeated calls and across display zones", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const values = (hour: Date) =>
      10_000 +
      Math.floor(
        (hour.getTime() - Date.parse("2026-12-29T14:00:00.000Z")) / hourMs,
      ) *
        50;
    const utcInput = {
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", values),
    };
    const first = buildMinuteSeries(utcInput);
    const second = buildMinuteSeries(utcInput);
    expect(second).toEqual(first);

    const shanghai = buildMinuteSeries({
      now,
      zone: "Asia/Shanghai",
      hourly: boundariesFor(now, "Asia/Shanghai", values),
    });
    const utcByTime = new Map(first.minutes.map((item) => [item.time, item]));
    let compared = 0;
    for (const minute of shanghai.minutes) {
      const other = utcByTime.get(minute.time);
      if (!other || minute.views === null || other.views === null) continue;
      expect(minute).toEqual(other);
      compared++;
    }
    expect(compared).toBeGreaterThan(60 * 5);
  });

  it("keeps real boundaries, integer increments and exact sums for positive deltas", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const series = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", (hour) => {
        const iso = hour.toISOString();
        if (iso === "2026-12-30T03:00:00.000Z") return 100;
        if (iso === "2026-12-30T04:00:00.000Z") return 160;
        return null;
      }),
    });
    expect(series.minutes).toHaveLength(overviewMinuteCount);
    expect(minuteAt(series.minutes, "2026-12-30T03:00:00.000Z").views).toBe(
      100,
    );
    expect(minuteAt(series.minutes, "2026-12-30T04:00:00.000Z").views).toBe(
      160,
    );
    const hour = minutesBetween(
      series.minutes,
      "2026-12-30T03:00:00.000Z",
      "2026-12-30T04:00:00.000Z",
    );
    expect(hour).toHaveLength(61);
    for (let index = 1; index < hour.length; index++) {
      expect(required(hour[index].views)).toBeGreaterThanOrEqual(
        required(hour[index - 1].views),
      );
      expect(Number.isInteger(hour[index].views)).toBe(true);
      expect(required(hour[index].newViews)).toBeGreaterThanOrEqual(0);
    }
    const transitions = hour.slice(1);
    expect(
      transitions.reduce((sum, item) => sum + required(item.newViews), 0),
    ).toBe(60);
    expectPercentFormula(hour);
    const shape = transitions.map((item) => item.newViews);
    expect(new Set(shape).size).toBeGreaterThan(1);
  });

  it("distributes negative deltas as descending segments without negative views", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const series = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", (hour) => {
        const iso = hour.toISOString();
        if (iso === "2026-12-30T03:00:00.000Z") return 200;
        if (iso === "2026-12-30T04:00:00.000Z") return 120;
        return null;
      }),
    });
    const hour = minutesBetween(
      series.minutes,
      "2026-12-30T03:00:00.000Z",
      "2026-12-30T04:00:00.000Z",
    );
    expect(hour[0].views).toBe(200);
    expect(hour.at(-1)?.views).toBe(120);
    for (let index = 1; index < hour.length; index++) {
      expect(required(hour[index].views)).toBeLessThanOrEqual(
        required(hour[index - 1].views),
      );
      expect(required(hour[index].views)).toBeGreaterThanOrEqual(120);
      expect(required(hour[index].newViews)).toBeLessThanOrEqual(0);
    }
    expect(
      hour.slice(1).reduce((sum, item) => sum + required(item.newViews), 0),
    ).toBe(-80);
    expectPercentFormula(hour);
  });

  it("keeps zero deltas flat", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const series = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", (hour) => {
        const iso = hour.toISOString();
        if (iso === "2026-12-30T03:00:00.000Z") return 150;
        if (iso === "2026-12-30T04:00:00.000Z") return 150;
        return null;
      }),
    });
    const hour = minutesBetween(
      series.minutes,
      "2026-12-30T03:00:00.000Z",
      "2026-12-30T04:00:00.000Z",
    );
    expect(hour.every((item) => item.views === 150)).toBe(true);
    expect(hour.slice(1).every((item) => item.newViews === 0)).toBe(true);
    expect(hour.slice(1).every((item) => item.changePercent === 0)).toBe(true);
  });

  it("renders missing hours as 60 minutes of 0 with -100% drop and null recovery", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const series = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", (hour) => {
        const iso = hour.toISOString();
        if (iso === "2026-12-30T00:00:00.000Z") return 100;
        if (iso === "2026-12-30T02:00:00.000Z") return 200;
        return null;
      }),
    });
    const missing = minutesBetween(
      series.minutes,
      "2026-12-30T01:00:00.000Z",
      "2026-12-30T01:59:00.000Z",
    );
    expect(missing).toHaveLength(60);
    expect(missing.every((item) => item.views === 0)).toBe(true);
    const drop = minuteAt(series.minutes, "2026-12-30T01:00:00.000Z");
    expect(drop).toMatchObject({
      views: 0,
      newViews: -100,
      changePercent: -100,
    });
    expect(minuteAt(series.minutes, "2026-12-30T00:59:00.000Z").views).toBe(
      100,
    );
    const recovery = minuteAt(series.minutes, "2026-12-30T02:00:00.000Z");
    expect(recovery.views).toBe(200);
    expect(recovery.newViews).toBe(200);
    expect(recovery.changePercent).toBeNull();
  });

  it("produces blank minutes for an all-empty window", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const series = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", () => null),
    });
    expect(series.minutes).toHaveLength(1441);
    expect(
      series.minutes.every(
        (item) =>
          item.views === null &&
          item.newViews === null &&
          item.changePercent === null,
      ),
    ).toBe(true);
    const empty = emptyOverviewData(now, "UTC");
    expect(overviewSchema.parse(empty)).toBeDefined();
    expect(empty.minutes.every((item) => item.views === null)).toBe(true);
  });

  it("uses baseline hours to compute the first minute's new views and change", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const series = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", (hour) => {
        const iso = hour.toISOString();
        if (iso === "2026-12-29T23:00:00.000Z") return 100;
        if (iso === "2026-12-30T00:00:00.000Z") return 160;
        if (iso === "2026-12-30T01:00:00.000Z") return 160;
        return null;
      }),
    });
    const first = minuteAt(series.minutes, "2026-12-30T00:00:00.000Z");
    expect(first.views).toBe(160);
    expect(first.newViews).toBeGreaterThanOrEqual(0);
    const firstNewViews = required(first.newViews);
    const previousValue = 160 - firstNewViews;
    expect(previousValue).toBeGreaterThan(0);
    expect(first.changePercent).toBeCloseTo(
      (firstNewViews / previousValue) * 100,
      10,
    );
    const noBaseline = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", (hour) =>
        hour.toISOString() === "2026-12-30T00:00:00.000Z" ? 160 : null,
      ),
    });
    expect(
      minuteAt(noBaseline.minutes, "2026-12-30T00:00:00.000Z"),
    ).toMatchObject({
      views: 160,
      newViews: 160,
      changePercent: null,
    });
  });

  it("renders through the last completed hour boundary and blanks later minutes", () => {
    const now = new Date("2026-12-30T06:35:00.000Z");
    const series = buildMinuteSeries({
      now,
      zone: "UTC",
      hourly: boundariesFor(now, "UTC", (hour) => 1_000 + hour.getUTCHours()),
    });
    expect(series.day).toMatchObject({
      date: "2026-12-30",
      zone: "UTC",
      start: "2026-12-30T00:00:00.000Z",
      end: "2026-12-31T00:00:00.000Z",
    });
    expect(
      minuteAt(series.minutes, "2026-12-30T06:00:00.000Z").views,
    ).not.toBeNull();
    expect(minuteAt(series.minutes, "2026-12-30T06:01:00.000Z")).toMatchObject({
      views: null,
      newViews: null,
      changePercent: null,
    });
    expect(
      series.minutes
        .filter(
          (item) =>
            Date.parse(item.time) > Date.parse("2026-12-30T06:00:00.000Z"),
        )
        .every((item) => item.views === null),
    ).toBe(true);
  });

  it("keeps the previous day fully shown through 00:00-01:00 and switches at 01:00", () => {
    const zone = "Asia/Shanghai";
    const beforeSwitch = new Date("2026-12-30T16:30:00.000Z");
    const previous = buildMinuteSeries({
      now: beforeSwitch,
      zone,
      hourly: boundariesFor(
        beforeSwitch,
        zone,
        (hour) => 1_000 + (Math.floor(hour.getTime() / hourMs) % 100),
      ),
    });
    expect(previous.day.date).toBe("2026-12-30");
    expect(previous.day.start).toBe("2026-12-29T16:00:00.000Z");
    expect(previous.day.end).toBe("2026-12-30T16:00:00.000Z");
    expect(previous.minutes[0].time).toBe(previous.day.start);
    expect(previous.minutes.at(-1)?.time).toBe(previous.day.end);
    expect(previous.minutes.at(-1)?.views).not.toBeNull();
    expect(previous.minutes.every((item) => item.views !== null)).toBe(true);

    const afterSwitch = new Date("2026-12-30T17:00:00.000Z");
    const next = buildMinuteSeries({
      now: afterSwitch,
      zone,
      hourly: boundariesFor(
        afterSwitch,
        zone,
        (hour) => 1_000 + (Math.floor(hour.getTime() / hourMs) % 100),
      ),
    });
    expect(next.day.date).toBe("2026-12-31");
    expect(next.day.start).toBe("2026-12-30T16:00:00.000Z");
    expect(next.minutes[0].views).not.toBeNull();
    expect(
      minuteAt(next.minutes, "2026-12-30T17:00:00.000Z").views,
    ).not.toBeNull();
    expect(minuteAt(next.minutes, "2026-12-30T17:01:00.000Z").views).toBeNull();
  });

  it("derives local midnight boundaries for +5:30 zones by interpolating adjacent UTC hours", () => {
    const zone = "Asia/Kolkata";
    const now = new Date("2026-12-30T19:15:00.000Z");
    const values = (hour: Date) => {
      const iso = hour.toISOString();
      if (iso === "2026-12-29T18:00:00.000Z") return 100;
      if (iso === "2026-12-29T19:00:00.000Z") return 160;
      return 1_000 + (Math.floor(hour.getTime() / hourMs) % 100);
    };
    const series = buildMinuteSeries({
      now,
      zone,
      hourly: boundariesFor(now, zone, values),
    });
    expect(series.day).toMatchObject({
      date: "2026-12-30",
      zone,
      start: "2026-12-29T18:30:00.000Z",
      end: "2026-12-30T18:30:00.000Z",
    });
    expect(series.minutes).toHaveLength(1441);
    expect(series.minutes[0].time).toBe("2026-12-29T18:30:00.000Z");
    expect(series.minutes.at(-1)?.time).toBe("2026-12-30T18:30:00.000Z");
    expect(series.minutes.at(-1)?.views).not.toBeNull();

    const startUtcNow = new Date("2026-12-29T20:15:00.000Z");
    const startUtc = buildMinuteSeries({
      now: startUtcNow,
      zone: "UTC",
      hourly: boundariesFor(startUtcNow, "UTC", values),
    });
    expect(series.minutes[0]).toEqual(
      minuteAt(startUtc.minutes, "2026-12-29T18:30:00.000Z"),
    );
    const endUtcNow = new Date("2026-12-30T19:15:00.000Z");
    const endUtc = buildMinuteSeries({
      now: endUtcNow,
      zone: "UTC",
      hourly: boundariesFor(endUtcNow, "UTC", values),
    });
    expect(series.minutes.at(-1)).toEqual(
      minuteAt(endUtc.minutes, "2026-12-30T18:30:00.000Z"),
    );

    const switched = new Date("2026-12-30T19:30:00.000Z");
    const nextDay = buildMinuteSeries({
      now: switched,
      zone,
      hourly: boundariesFor(switched, zone, values),
    });
    expect(nextDay.day.date).toBe("2026-12-31");
    expect(nextDay.day.start).toBe("2026-12-30T18:30:00.000Z");
    expect(
      minuteAt(nextDay.minutes, "2026-12-30T19:00:00.000Z").views,
    ).not.toBeNull();
    expect(
      minuteAt(nextDay.minutes, "2026-12-30T19:01:00.000Z").views,
    ).toBeNull();
  });

  it("handles DST spring-forward and fall-back days with correct UTC instants", () => {
    const zone = "America/New_York";
    const springNow = new Date("2026-03-08T12:35:00.000Z");
    const spring = buildMinuteSeries({
      now: springNow,
      zone,
      hourly: boundariesFor(
        springNow,
        zone,
        (hour) => 1_000 + (Math.floor(hour.getTime() / hourMs) % 100),
      ),
    });
    expect(spring.day).toMatchObject({
      date: "2026-03-08",
      start: "2026-03-08T05:00:00.000Z",
      end: "2026-03-09T04:00:00.000Z",
    });
    expect(spring.minutes).toHaveLength(1441);
    expect(spring.minutes[0].time).toBe(spring.day.start);
    expect(spring.minutes.at(-1)?.time).toBe(spring.day.end);
    expect(
      minuteAt(spring.minutes, "2026-03-08T12:00:00.000Z").views,
    ).not.toBeNull();
    expect(
      minuteAt(spring.minutes, "2026-03-08T12:01:00.000Z").views,
    ).toBeNull();
    for (let index = 1; index < spring.minutes.length; index++)
      expect(Date.parse(spring.minutes[index].time)).toBeGreaterThanOrEqual(
        Date.parse(spring.minutes[index - 1].time),
      );

    const fallNow = new Date("2026-11-01T12:35:00.000Z");
    const fall = buildMinuteSeries({
      now: fallNow,
      zone,
      hourly: boundariesFor(
        fallNow,
        zone,
        (hour) => 1_000 + (Math.floor(hour.getTime() / hourMs) % 100),
      ),
    });
    expect(fall.day).toMatchObject({
      date: "2026-11-01",
      start: "2026-11-01T04:00:00.000Z",
      end: "2026-11-02T05:00:00.000Z",
    });
    expect(fall.minutes).toHaveLength(1441);
    expect(fall.minutes[0].time).toBe(fall.day.start);
    expect(fall.minutes.at(-1)?.time).toBe(fall.day.end);
    expect(
      minuteAt(fall.minutes, "2026-11-01T12:00:00.000Z").views,
    ).not.toBeNull();
    expect(minuteAt(fall.minutes, "2026-11-01T12:01:00.000Z").views).toBeNull();
  });

  it("interpolates non-hour local midnight on a half-hour DST transition", () => {
    const zone = "Australia/Lord_Howe";
    const now = new Date("2026-10-04T06:35:00.000Z");
    const values = (hour: Date) => {
      const iso = hour.toISOString();
      if (iso === "2026-10-03T13:00:00.000Z") return 100;
      if (iso === "2026-10-03T14:00:00.000Z") return 160;
      return 1_000 + (Math.floor(hour.getTime() / hourMs) % 100);
    };
    const series = buildMinuteSeries({
      now,
      zone,
      hourly: boundariesFor(now, zone, values),
    });
    expect(series.day).toMatchObject({
      date: "2026-10-04",
      zone,
      start: "2026-10-03T13:30:00.000Z",
      end: "2026-10-04T13:00:00.000Z",
    });
    expect(series.minutes).toHaveLength(1441);
    expect(series.minutes[0].time).toBe(series.day.start);
    expect(series.minutes.at(-1)?.time).toBe(series.day.end);
    const utcNow = new Date("2026-10-03T15:00:00.000Z");
    const utc = buildMinuteSeries({
      now: utcNow,
      zone: "UTC",
      hourly: boundariesFor(utcNow, "UTC", values),
    });
    expect(series.minutes[0]).toEqual(
      minuteAt(utc.minutes, "2026-10-03T13:30:00.000Z"),
    );
    expectPercentFormula(
      minutesBetween(
        series.minutes,
        "2026-10-03T13:30:00.000Z",
        "2026-10-03T14:00:00.000Z",
      ),
    );
  });
});
