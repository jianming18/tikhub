import { z } from "zod";
import { apiErrorSchema, paginatedDataSchema } from "./api.js";
import {
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
} from "./enums.js";

const id = z.string().min(1);
const time = z.iso.datetime();
const count = z.int().nonnegative();
export const collectionNameSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
});
const collectionSchema = collectionNameSchema.extend({
  id,
  createdAt: time,
  updatedAt: time,
});
const accountGroupSchema = collectionSchema.extend({
  accountCount: count,
});
export const mediaCollectionSchema = collectionSchema.extend({
  mediaCount: count,
});
export const accountGroupsPageSchema = paginatedDataSchema(accountGroupSchema);
export const mediaCollectionsPageSchema = paginatedDataSchema(
  mediaCollectionSchema,
);
export const deletedResourceSchema = z.object({ deletedId: id });

export const targetLanguageSchema = z
  .string()
  .trim()
  .max(100)
  .refine((value) => {
    try {
      return Intl.getCanonicalLocales(value).length === 1;
    } catch {
      return false;
    }
  })
  .transform((value) => Intl.getCanonicalLocales(value)[0]);
export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => {
    if (/^[+-]/.test(value)) return false;
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
export const accountProfileSchema = z.strictObject({
  groupId: id.nullable(),
  alias: z.string().trim().min(1).max(100).nullable(),
  notes: z.string().trim().max(2000).nullable(),
});
export const accountProfilePatchSchema = accountProfileSchema.partial();
export type AccountProfile = z.infer<typeof accountProfileSchema>;
export const emptyAccountProfile: AccountProfile = {
  groupId: null,
  alias: null,
  notes: null,
};
export const accountProfileResultSchema = z.object({
  id,
  profile: accountProfileSchema,
});
export const accountQuerySchema = z.object({ groupId: id.optional() });
const publishSummarySchema = z.object({
  id,
  mediaFileId: id,
  status: publishStatusSchema,
  scheduledAt: time.nullable(),
  updatedAt: time,
});
export const accountDetailsSchema = z.object({
  account: z.object({
    id,
    platform: platformSchema,
    username: z.string(),
    displayName: z.string(),
    avatarUrl: z.string().nullable(),
    status: socialAccountStatusSchema,
  }),
  profile: accountProfileSchema,
  sync: z.object({
    historyPending: z.boolean().optional(),
    lastSyncFailedAt: time.nullish(),
    lastSyncedAt: time.nullable(),
    nextSyncAt: time.nullable(),
  }),
  authorization: z.object({
    status: socialAccountStatusSchema,
    grantedScopes: z.array(z.string()).nullable(),
    expiresAt: time.nullable(),
    canReauthorize: z.boolean(),
  }),
  recentPublishes: z.array(publishSummarySchema),
  upcomingPublishes: z.array(publishSummarySchema),
});

const uniqueIds = z
  .array(id)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length);
const mediaIds = uniqueIds.refine((ids) => ids.length > 0);
export const mediaMetadataStatusSchema = z.enum([
  "pending",
  "ready",
  "unavailable",
  "failed",
]);
export const mediaSortSchema = z.enum(["newest", "oldest", "largest"]);
export const mediaDownloadQuerySchema = z.object({
  attachment: z.literal("true").optional(),
});
export const mediaQuickFilterSchema = z.enum([
  "published",
  "unpublished",
  "scheduled",
  "failed",
]);
export const mediaCollectionQueryFields = {
  folderId: id.optional(),
  tagId: id.optional(),
};
export const mediaOrganizationSchema = z.strictObject({
  folderId: id.nullable(),
  tagIds: z.array(id),
});
export const mediaOrganizationPatchSchema = mediaOrganizationSchema
  .extend({ tagIds: uniqueIds })
  .partial();
export const mediaOrganizationResultSchema = mediaOrganizationSchema.extend({
  id,
});
export const mediaExtraSchema = mediaOrganizationSchema.extend({
  hasThumbnail: z.boolean(),
  publishedPlatforms: z.array(platformSchema),
  publishedCount: count,
});
export const bulkMoveSchema = z.strictObject({
  mediaFileIds: mediaIds,
  folderId: id.nullable(),
});
export const bulkTagsSchema = z
  .strictObject({
    mediaFileIds: mediaIds,
    addTagIds: uniqueIds.default([]),
    removeTagIds: uniqueIds.default([]),
  })
  .refine(
    ({ addTagIds, removeTagIds }) =>
      !addTagIds.some((tag) => removeTagIds.includes(tag)),
  );
export const bulkDeleteSchema = z.strictObject({
  mediaFileIds: mediaIds,
  confirmed: z.literal(true),
});
export const bulkDraftsSchema = z
  .strictObject({
    batchId: id,
    targets: z
      .array(z.strictObject({ id, mediaFileId: id, socialAccountId: id }))
      .min(1)
      .max(100),
  })
  .refine(
    ({ targets }) =>
      new Set(targets.map((target) => target.id)).size === targets.length,
  );
const bulkItemErrorSchema = apiErrorSchema.shape.error;
export const bulkMediaResultSchema = z.object({
  results: z.array(
    z.union([
      z.object({ id, error: bulkItemErrorSchema }),
      z.object({ id, folderId: id.nullable() }),
      z.object({ id, tagIds: z.array(id) }),
      z.object({ id, cleanupStatus: z.enum(["deleted", "deleting"]) }),
    ]),
  ),
});
