import { z } from "zod";

export const overviewRangeSchema = z.enum(["7d", "30d"]);

const count = z.int().nonnegative();
const nullableCount = count.nullable();
const nullableDelta = z.int().nullable();
const changeSchema = z.object({
  value: nullableDelta,
  percent: z.number().nullable(),
});
const platformHourSchema = z.object({
  views: nullableCount,
  newViews: nullableDelta,
});
const hourSchema = z.object({
  hour: z.iso.datetime(),
  current: z.boolean(),
  views: nullableCount,
  newViews: nullableDelta,
  change: changeSchema,
  platforms: z.object({
    tiktok: platformHourSchema,
    youtube: platformHourSchema,
  }),
});
const platformSummarySchema = z.object({
  views: nullableCount,
  newViews: nullableDelta,
  change: changeSchema,
  totalNewViews: nullableDelta,
});

export const overviewSchema = z.object({
  hours: z.array(hourSchema).length(24),
  summary: z.object({
    views: nullableCount,
    newViews: nullableDelta,
    change: changeSchema,
    totalNewViews: nullableDelta,
    updatedAt: z.iso.datetime().nullable(),
    currentHourPending: z.boolean(),
  }),
  platforms: z.object({
    tiktok: platformSummarySchema,
    youtube: platformSummarySchema,
  }),
});

export type OverviewData = z.infer<typeof overviewSchema>;
export type OverviewHour = OverviewData["hours"][number];
export type OverviewPlatform = keyof OverviewData["platforms"];
