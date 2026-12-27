import { z } from "zod";
import { paginatedDataSchema, paginationQuerySchema } from "./api.js";
import { jobStatusSchema, publishStatusSchema } from "./enums.js";
import { publishTargetSchema } from "./publish-targets.js";
import { resourceOwnerSchema } from "./workspace.js";

const {
  id,
  batchId,
  version,
  mediaFileId,
  socialAccountId,
  platform,
  copy,
  quotaUtcDate,
  scheduleTimeZone,
} = publishTargetSchema.shape;
const offsetTime = z.iso.datetime({ offset: true });
const nonDraftStatus = publishStatusSchema.exclude([
  publishStatusSchema.enum.draft,
]);

export const publishCalendarQuerySchema = paginationQuerySchema
  .extend({
    from: offsetTime.optional(),
    to: offsetTime.optional(),
    start: offsetTime.optional(),
    end: offsetTime.optional(),
    platform: platform.optional(),
    socialAccountId: socialAccountId.optional(),
    accountId: socialAccountId.optional(),
    status: nonDraftStatus.optional(),
  })
  .transform(
    ({ from, to, start, end, socialAccountId, accountId, ...rest }, ctx) => {
      const lower = from ?? start;
      const upper = to ?? end;
      if (
        !lower ||
        !upper ||
        Date.parse(lower) >= Date.parse(upper) ||
        (from && start && Date.parse(from) !== Date.parse(start)) ||
        (to && end && Date.parse(to) !== Date.parse(end)) ||
        (socialAccountId && accountId && socialAccountId !== accountId)
      ) {
        ctx.addIssue({
          code: "custom",
          message: "Provide a consistent, increasing calendar range",
        });
        return z.NEVER;
      }
      return {
        ...rest,
        from: lower,
        to: upper,
        socialAccountId: socialAccountId ?? accountId,
      };
    },
  );

export const publishCalendarItemSchema = z.object({
  owner: resourceOwnerSchema.optional(),
  id,
  batchId,
  version,
  mediaFileId,
  socialAccountId,
  platform,
  quotaUtcDate,
  scheduleTimeZone,
  scheduledAt: z.iso.datetime(),
  status: nonDraftStatus,
  canReschedule: z.boolean(),
  account: z.object({ displayName: z.string(), username: z.string() }),
  media: z.object({ originalFilename: z.string() }),
  copy,
});

export const publishCalendarSchema = paginatedDataSchema(
  publishCalendarItemSchema,
);

export const publishCalendarRescheduleSchema = z.strictObject({
  expectedVersion: version,
  scheduledAt: offsetTime,
  scheduleTimeZone: scheduleTimeZone.unwrap(),
});

export const publishScheduleConflictSchema = z.object({
  status: publishStatusSchema,
  jobStatus: jobStatusSchema.nullable(),
  scheduledAt: publishTargetSchema.shape.scheduledAt,
  version,
});

export const publishRescheduleResultSchema = z.object({
  target: publishTargetSchema,
});

export type PublishCalendarQuery = z.output<typeof publishCalendarQuerySchema>;
export type PublishCalendarItem = z.infer<typeof publishCalendarItemSchema>;
export type PublishCalendarReschedule = z.infer<
  typeof publishCalendarRescheduleSchema
>;
