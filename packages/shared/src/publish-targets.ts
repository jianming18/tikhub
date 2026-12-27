import { z } from "zod";
import { apiErrorSchema } from "./api.js";
import { platformSchema, publishStatusSchema } from "./enums.js";
import {
  platformParamsSchema,
  publicationSchema,
  publishCopySchema,
  youtubeDescriptionBytes,
} from "./workspace.js";

const id = z.string().min(1).max(255);
const version = z.int().positive();
const publishTargetBatchLimit = 100;
const platform = platformSchema.enum;
const nullableText = z.string().trim().max(2200).nullish();
export const tiktokCopySchema = z.strictObject({
  caption: nullableText,
  hashtags: publishCopySchema.shape.tags.nullish(),
});
export const youtubeCopySchema = z.strictObject({
  title: z.string().trim().max(100).nullish(),
  description: z.string().trim().max(youtubeDescriptionBytes).nullish(),
  tags: publishCopySchema.shape.tags.nullish(),
});
const copySchema = z.union([tiktokCopySchema, youtubeCopySchema]).nullable();
const draftParams = z.strictObject({
  [platform.tiktok]: platformParamsSchema.shape.tiktok
    .unwrap()
    .partial()
    .optional(),
  [platform.youtube]: platformParamsSchema.shape.youtube
    .unwrap()
    .partial()
    .optional(),
});

const editable = z.strictObject({
  copy: copySchema,
  platformParams: draftParams,
  scheduledAt: z.iso.datetime({ offset: true }).nullable(),
  scheduleTimeZone: z.string().min(1).max(255).nullable(),
});
const versioned = z.strictObject({ id, expectedVersion: version });
const createTarget = editable.extend({
  id,
  mediaFileId: id,
  socialAccountId: id,
});

function distinctTargets<T extends z.ZodType<{ id: string }>>(item: T) {
  return z
    .array(item)
    .min(1)
    .max(publishTargetBatchLimit)
    .refine(
      (items) =>
        new Set(items.map(({ id: targetId }) => targetId)).size ===
        items.length,
      "Duplicate target IDs",
    );
}

export const publishSubmitSchema = z.strictObject({
  batchId: id,
  targets: distinctTargets(createTarget)
    .max(platformSchema.options.length)
    .refine(
      (items) =>
        new Set(items.map((item) => item.socialAccountId)).size ===
        items.length,
      "Duplicate target accounts",
    )
    .refine(
      (items) =>
        items.every((item) => item.mediaFileId === items[0].mediaFileId),
      "Select one video per publication",
    ),
});
export const publishBatchSelectionSchema = z.strictObject({
  targets: distinctTargets(versioned),
});
export const publishRetrySchema = editable.extend({ expectedVersion: version });

export const publishTargetSchema = editable.extend({
  originalFilename: z.string().optional(),
  id,
  batchId: id.nullable(),
  version,
  mediaFileId: id,
  socialAccountId: id,
  platform: platformSchema,
  status: publishStatusSchema,
  scheduledAt: z.iso.datetime().nullable(),
  quotaUtcDate: z.iso.date().nullable(),
  retryOfId: id.nullable(),
  updatedAt: z.iso.datetime(),
});

export const publicationWithTargetSchema = publicationSchema.extend({
  batchId: publishTargetSchema.shape.batchId,
  version: publishTargetSchema.shape.version,
  copy: publishTargetSchema.shape.copy,
  scheduleTimeZone: publishTargetSchema.shape.scheduleTimeZone,
  targetPlatformParams: draftParams,
});

export const publishBatchResultsSchema = z.object({
  batchId: id,
  results: z.array(
    z.union([
      z.object({ id, target: publishTargetSchema }),
      z.object({ id, error: apiErrorSchema.shape.error }),
    ]),
  ),
});

export type PublishTarget = z.infer<typeof publishTargetSchema>;
export type PublishTargetEdit = z.infer<typeof editable>;
export type PublishSubmit = z.infer<typeof publishSubmitSchema>;
export type PublishBatchResults = z.infer<typeof publishBatchResultsSchema>;
export type PublishBatchSelection = z.infer<typeof publishBatchSelectionSchema>;
export type PublishRetry = z.infer<typeof publishRetrySchema>;
