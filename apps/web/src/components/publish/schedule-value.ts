import {
  calendarClock,
  calendarDate,
  type MediaListItem,
  resolveCalendarTime,
} from "@tikhub/shared";

export type ScheduleValue = { date: string | null; time: string };

export function resolveScheduleValue(value: ScheduleValue, zone: string) {
  return resolveCalendarTime(value.date, value.time, zone);
}

export function scheduledIso({ date, time }: ScheduleValue, zone: string) {
  const resolved = resolveCalendarTime(date, time, zone);
  return resolved.kind === "valid" ? resolved.scheduledAt : null;
}

export type ScheduleSnapshot = {
  scheduledAt: string;
  timeZone: string;
  version: number;
};

export function scheduleSnapshotFromJob(
  job: Pick<
    MediaListItem["scheduledJobs"][number],
    "scheduledAt" | "scheduleTimeZone" | "version"
  >,
  displayZone: string,
): ScheduleSnapshot {
  return {
    scheduledAt: job.scheduledAt,
    timeZone: job.scheduleTimeZone ?? displayZone,
    version: job.version,
  };
}

export function scheduleValueFromSnapshot(
  snapshot: ScheduleSnapshot,
): ScheduleValue {
  const instant = new Date(snapshot.scheduledAt);
  return {
    date: calendarDate(instant, snapshot.timeZone),
    time: calendarClock(instant, snapshot.timeZone),
  };
}

export function isSameScheduleSnapshot(
  a: ScheduleSnapshot,
  b: ScheduleSnapshot,
) {
  return (
    a.version === b.version &&
    a.scheduledAt === b.scheduledAt &&
    a.timeZone === b.timeZone
  );
}
