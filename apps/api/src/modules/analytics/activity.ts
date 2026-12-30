import {
  type Db,
  jobs,
  jobType,
  publishKey,
  publishRecords as records,
} from "@tikhub/db";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";

type Window = { from: string; to: string };
export function publicationHours(
  samples: Date[],
  window: Window,
  timeZone: string,
  titles?: string[],
) {
  if (!samples.length) return;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const days = Array.from({ length: 7 }, () =>
    Array<number | null>(24).fill(null),
  );
  function add(at: Date, n: number) {
    const parts = formatter.formatToParts(at);
    const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(
      parts.find((p) => p.type === "weekday")?.value ?? "",
    );
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    days[day][hour] = (days[day][hour] ?? 0) + n;
    return { day, hour };
  }
  // Cover local half-hour DST transitions and fractional offsets, leaving hours outside the window blank.
  const end = Date.parse(window.to);
  for (let t = Date.parse(window.from); t < end; t += 900000)
    add(new Date(t), 0);
  const slots = new Map<
    number,
    { day: number; hour: number; count: number; titles: string[] }
  >();
  samples.forEach((sample, index) => {
    const { day, hour } = add(sample, 1);
    const key = day * 24 + hour;
    const slot = slots.get(key) ?? { day, hour, count: 0, titles: [] };
    slot.count++;
    const title = titles?.[index];
    if (title && slot.titles.length < 5) slot.titles.push(title.slice(0, 120));
    slots.set(key, slot);
  });
  return {
    timeZone,
    sampleCount: samples.length,
    slots: Array.from(slots.values()),
    days: days.map((row) =>
      row.map((n) =>
        n === null ? null : Math.round((n * 10000) / samples.length) / 100,
      ),
    ),
  };
}

export async function localActivity(
  db: Db,
  owner: string | null,
  ids: string[],
  window: Window,
  timeZone: string,
  includeTitles = false,
) {
  if (!ids.length) return;
  // A draft may predate submission. Pick the first enqueue before applying the window.
  const first = sql<Date>`min(${jobs.createdAt})`.mapWith(jobs.createdAt);
  const samples = await db
    .select({ at: first, title: records.title })
    .from(records)
    .innerJoin(
      jobs,
      and(
        eq(jobs.type, jobType.publish_video),
        eq(jobs.dedupeKey, sql`${publishKey("")} || ${records.id}`),
        sql`${jobs.payload}->>'publishRecordId' = ${records.id}`,
        sql`${jobs.payload}->>'userId' = ${records.userId}`,
      ),
    )
    .where(
      and(
        owner === null ? undefined : eq(records.userId, owner),
        inArray(records.socialAccountId, ids),
      ),
    )
    .groupBy(records.id)
    .having(
      and(
        gte(first, new Date(window.from).toISOString()),
        lt(first, new Date(window.to).toISOString()),
      ),
    )
    .orderBy(first, records.id);
  return publicationHours(
    samples.map((s) => s.at),
    window,
    timeZone,
    includeTitles ? samples.map((row) => row.title || "") : undefined,
  );
}
