import { z } from "zod";
import { paginationQuerySchema } from "./api.js";
import {
  jobStatusSchema,
  jobTypeSchema,
  mediaFileStatusSchema,
  platformSchema,
  publishStatusSchema,
  userRoleSchema,
  userStatusSchema,
} from "./enums.js";

import {
  mediaCollectionQueryFields,
  mediaQuickFilterSchema,
  mediaSortSchema,
} from "./governance.js";
import { utcDaySchema } from "./insights.js";

const count = z.int().nonnegative();

export const quotaTierSchema = z.object({
  id: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  maxAccounts: count,
  maxDailyPublishes: count,
  maxStorageBytes: count,
  maxFileSizeBytes: count,
});

export const profileUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.email(),
  role: userRoleSchema,
  status: userStatusSchema,
});

export const quotaUsageSchema = z.object({
  connectedAccounts: count,
  dailyPublishes: count,
  storageBytes: count,
  largestFileBytes: count,
});

export const profileSchema = z.object({
  storageSummary: z
    .object({ usedBytes: count, totalCapacityBytes: count, bucketCount: count })
    .optional(),
  user: profileUserSchema,
  quotaTier: quotaTierSchema.nullable(),
  usage: quotaUsageSchema,
});

export const mediaQuerySchema = paginationQuerySchema.extend({
  ownerId: z.string().min(1).optional(),
  ...mediaCollectionQueryFields,
  quick: mediaQuickFilterSchema.optional(),
  sort: mediaSortSchema.optional(),
  status: mediaFileStatusSchema.optional(),
  search: z.string().trim().min(1).max(255).optional(),
});

export const publishQuerySchema = paginationQuerySchema.extend({
  groupBy: z.literal("batch").optional(),
  status: publishStatusSchema.optional(),
  platform: platformSchema.optional(),
  socialAccountId: z.string().min(1).optional(),
  mediaFileId: z.string().min(1).optional(),
});

export const publishHistoryQuerySchema = publishQuerySchema.extend({
  status: publishStatusSchema
    .exclude([publishStatusSchema.enum.draft])
    .optional(),
});

export const publishExportQuerySchema = publishHistoryQuerySchema
  .omit({ page: true, pageSize: true, groupBy: true })
  .extend({ scope: z.literal("all").optional() })
  .strict();

export const adminUserSortSchema = z.enum([
  "newest",
  "oldest",
  "mostStorage",
  "leastStorage",
]);
export const adminUsersQuerySchema = paginationQuerySchema.extend({
  sort: adminUserSortSchema.optional(),
  email: z.string().trim().min(1).optional(),
  tierId: z.string().min(1).optional(),
  status: userStatusSchema.optional(),
});

export const jobsQuerySchema = paginationQuerySchema.extend({
  jobId: z.string().min(1).optional(),
  email: adminUsersQuerySchema.shape.email,
  platform: platformSchema.optional(),
  userId: z.string().min(1).optional(),
  runDate: utcDaySchema.optional(),
  type: jobTypeSchema.optional(),
  status: jobStatusSchema.optional(),
});

export type QuotaTier = z.infer<typeof quotaTierSchema>;
export type QuotaUsage = z.infer<typeof quotaUsageSchema>;
export type ProfileUser = z.infer<typeof profileUserSchema>;
export type Profile = z.infer<typeof profileSchema>;
export type MediaQuery = z.infer<typeof mediaQuerySchema>;
export type PublishQuery = z.infer<typeof publishQuerySchema>;
export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type JobsQuery = z.infer<typeof jobsQuerySchema>;
