import { z } from "zod";
import { timezoneSchema } from "./governance.js";

export const overviewDefaultZone = "Asia/Shanghai";
export const overviewRangeSchema = z.enum(["7d", "30d"]);

export const overviewQuerySchema = z.object({
  zone: timezoneSchema.default(overviewDefaultZone),
});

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
const hourBoundarySchema = z.object({
  hour: z.iso.datetime(),
  views: nullableCount,
  newViews: nullableDelta,
  change: changeSchema,
  platforms: z.object({
    tiktok: platformHourSchema,
    youtube: platformHourSchema,
  }),
});
const minuteSchema = z
  .strictObject({
    time: z.iso.datetime(),
    views: nullableCount,
    newViews: nullableDelta,
    changePercent: z.number().nullable(),
  })
  .superRefine((minute, context) => {
    if (
      minute.views === null &&
      (minute.newViews !== null || minute.changePercent !== null)
    )
      context.addIssue({
        code: "custom",
        message: "Blank minutes must have null metrics",
      });
    if (minute.newViews === null && minute.changePercent !== null)
      context.addIssue({
        code: "custom",
        message: "Change percent requires new views",
      });
  });
const platformSummarySchema = z.object({
  views: nullableCount,
  newViews: nullableDelta,
  change: changeSchema,
  totalNewViews: nullableDelta,
});

export const overviewDaySchema = z.object({
  date: z.iso.date(),
  zone: timezoneSchema,
  start: z.iso.datetime(),
  end: z.iso.datetime(),
});
export const overviewMinuteSchema = minuteSchema;
export const overviewHourBoundarySchema = hourBoundarySchema;

export const overviewSchema = z.object({
  day: overviewDaySchema,
  minutes: z.array(minuteSchema).length(1441),
  hours: z.array(hourBoundarySchema),
  summary: z.object({
    views: nullableCount,
    newViews: nullableDelta,
    changePercent: z.number().nullable(),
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
export type OverviewDay = OverviewData["day"];
export type OverviewMinute = OverviewData["minutes"][number];
export type OverviewHourBoundary = OverviewData["hours"][number];
export type OverviewPlatform = keyof OverviewData["platforms"];
