import {
  platformEndpointSchema,
  shiftDay,
  youtubeDailyRowSchema,
} from "@tikhub/shared";
import { zonedDay } from "@tikhub/shared/server";
import { z } from "zod";
import { analyticsApi, googleResult } from "./google-client.js";

const columns = {
  day: "reportDate",
  views: "views",
  estimatedMinutesWatched: "minutes",
  subscribersGained: "gained",
  subscribersLost: "lost",
  likes: "likes",
  comments: "comments",
  shares: "shares",
} as const;
const report = z.object({
  columnHeaders: z.array(
    z.object({
      name: z.enum(Object.keys(columns) as (keyof typeof columns)[]),
    }),
  ),
  rows: z.array(z.array(z.unknown())).nullish(),
});

// Analytics dates are Pacific calendar days. Never overwrite the UTC cumulative snapshots with these.
export async function fetchYoutubeDays(
  token: string,
  channelId: string,
  signal: AbortSignal,
  now = new Date(),
) {
  const today = zonedDay(now, "America/Los_Angeles");
  const startDate = shiftDay(today, -30);
  const endDate = shiftDay(today, -1);
  const result = report.parse(
    await googleResult(
      platformEndpointSchema.enum.analytics,
      token,
      signal,
      (options) =>
        analyticsApi.reports.query(
          {
            ids: `channel==${channelId}`,
            dimensions: "day",
            startDate,
            endDate,
            metrics: Object.keys(columns)
              .filter((k) => k !== "day")
              .join(","),
          },
          options,
        ),
    ),
  );
  const dates = new Set<string>();
  return (result.rows ?? []).map((values) => {
    const row = youtubeDailyRowSchema.parse(
      Object.fromEntries(
        result.columnHeaders.map(({ name }, i) => [columns[name], values[i]]),
      ),
    );
    if (
      row.reportDate < startDate ||
      row.reportDate > endDate ||
      dates.has(row.reportDate)
    )
      throw new Error("Invalid report date");
    dates.add(row.reportDate);
    return row;
  });
}
