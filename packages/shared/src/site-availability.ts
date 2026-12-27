import { z } from "zod";

export const announcementLevelSchema = z.enum(["info", "notice", "warning"]);
const timestamp = z.iso.datetime({ offset: true });
const instantInput = timestamp
  .refine((value) => Number.isFinite(Date.parse(value)))
  .transform((value) => new Date(value).toISOString())
  .nullable()
  .default(null);

const messageSchema = z.strictObject({
  zh: z.string().trim().max(1000),
});

const announcementFields = {
  enabled: z.boolean(),
  level: announcementLevelSchema,
  message: messageSchema,
  startsAt: instantInput,
  endsAt: instantInput,
};

export const siteAvailabilityInputSchema = z
  .strictObject({
    announcement: z.strictObject(announcementFields),
  })
  .superRefine(({ announcement }, ctx) => {
    if (announcement.enabled && !announcement.message.zh)
      ctx.addIssue({
        code: "custom",
        path: ["announcement", "message", "zh"],
        message: "Required",
      });
    if (
      announcement.startsAt &&
      announcement.endsAt &&
      announcement.startsAt >= announcement.endsAt
    )
      ctx.addIssue({
        code: "custom",
        path: ["announcement", "endsAt"],
        message: "End must follow start",
      });
  });

export const siteAvailabilityWriteSchema =
  siteAvailabilityInputSchema.safeExtend({
    expectedUpdatedAt: timestamp.nullable(),
  });
export type SiteAvailabilityWrite = z.output<
  typeof siteAvailabilityWriteSchema
>;

const announcementSchema = z.object({
  ...announcementFields,
  version: z.int().nonnegative(),
});

export const siteAvailabilitySchema = z.object({
  announcement: announcementSchema,
  updatedAt: timestamp.nullable(),
});

export const siteStatusSchema = z.object({
  announcement: announcementSchema.omit({ enabled: true }).nullable(),
});

export type SiteAvailability = z.output<typeof siteAvailabilitySchema>;
export type SiteAvailabilityInput = z.output<
  typeof siteAvailabilityInputSchema
>;
export type SiteStatus = z.output<typeof siteStatusSchema>;

export const defaultSiteAvailability: SiteAvailability = {
  announcement: {
    enabled: false,
    level: announcementLevelSchema.enum.info,
    message: { zh: "" },
    startsAt: null,
    endsAt: null,
    version: 0,
  },
  updatedAt: null,
};

export function activeSiteStatus(
  { announcement: { enabled, ...announcement } }: SiteAvailability,
  now = new Date(),
): SiteStatus {
  const { startsAt, endsAt } = announcement;
  return {
    announcement:
      enabled &&
      (!startsAt || now.getTime() >= Date.parse(startsAt)) &&
      (!endsAt || now.getTime() < Date.parse(endsAt))
        ? announcement
        : null,
  };
}

export function updateSiteAvailability(
  current: SiteAvailability,
  input: SiteAvailabilityInput,
  now = new Date(),
) {
  const changedFields = (
    Object.keys(
      announcementFields,
    ) as (keyof SiteAvailabilityInput["announcement"])[]
  )
    .filter(
      (key) =>
        JSON.stringify(input.announcement[key]) !==
        JSON.stringify(current.announcement[key]),
    )
    .map((key) => `announcement.${key}`);
  if (!changedFields.length) return { value: current, changedFields };
  const version = current.announcement.version + 1;
  return {
    value: {
      announcement: { ...input.announcement, version },
      updatedAt: new Date(
        Math.max(
          now.getTime(),
          current.updatedAt ? Date.parse(current.updatedAt) + 1 : 0,
        ),
      ).toISOString(),
    },
    changedFields,
  };
}
