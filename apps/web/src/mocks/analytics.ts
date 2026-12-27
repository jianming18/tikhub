import { type Analytics, jobTypeSchema } from "@tikhub/shared";
import { publicationHours } from "../server/insights/activity";
import { jobs, publishRecords } from "./data";

export function mockAnalytics(
  owner: string | null,
  ids: string[],
  window: { from: string; to: string },
  timeZone = "UTC",
  includeTitles = false,
): Analytics | undefined {
  const first = new Map<string, number>();
  for (const { type, payload, createdAt } of jobs) {
    const id = payload.publishRecordId;
    if (
      type !== jobTypeSchema.enum.publish_video ||
      typeof id !== "string" ||
      (owner !== null &&
        payload.userId !== undefined &&
        payload.userId !== owner)
    )
      continue;
    const at = Date.parse(createdAt);
    if (at < (first.get(id) ?? Infinity)) first.set(id, at);
  }
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  const samples = publishRecords
    .flatMap(({ id, userId, socialAccountId, title }) => {
      const at = first.get(id);
      return (owner === null || userId === owner) &&
        ids.includes(socialAccountId) &&
        at !== undefined &&
        at >= from &&
        at < to
        ? [{ id, at, title }]
        : [];
    })
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const activity = publicationHours(
    samples.map((row) => new Date(row.at)),
    window,
    timeZone,
    includeTitles ? samples.map((row) => row.title || "") : undefined,
  );
  return activity ? { activity } : undefined;
}
