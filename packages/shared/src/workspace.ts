import { z } from "zod";
import {
  mediaFileStatusSchema,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
} from "./enums.js";
import { publicationErrorSchema } from "./errors.js";

import {
  accountProfileSchema,
  emptyAccountProfile,
  mediaExtraSchema,
  mediaMetadataStatusSchema,
} from "./governance.js";

import { platformTrafficSchema } from "./platform-traffic.js";

const count = z.int().nonnegative();
const timestamp = z.iso.datetime();
const id = z.string().min(1);
export const httpUrlSchema = z.url({ protocol: /^https?$/ });

const platformProfileSchema = z.object({
  uploadsPlaylist: id.optional(),
  avatarSmall: httpUrlSchema.optional(),
  avatarLarge: httpUrlSchema.optional(),
  biography: z.string().optional(),
  profileUrl: httpUrlSchema.optional(),
  verified: z.boolean().optional(),
  followingCount: count.optional(),
});
export type PlatformProfile = z.infer<typeof platformProfileSchema>;

export const accountPauseSchema = z.strictObject({ paused: z.boolean() });
export const resourceOwnerSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.email(),
});
export const socialAccountSchema = z.object({
  owner: resourceOwnerSchema.optional(),
  paused: z.boolean().optional(),
  id,
  userId: id,
  platformAccountId: id,
  platformProfile: platformProfileSchema.nullish(),
  profile: accountProfileSchema.default(emptyAccountProfile),
  platform: platformSchema,
  username: z.string(),
  displayName: z.string(),
  avatarUrl: httpUrlSchema.nullable(),
  status: socialAccountStatusSchema,
  followerCount: count.nullable(),
  totalViews: count.nullable(),
  totalLikes: count.nullable(),
  videoCount: count.nullable(),
  createdAt: timestamp,
  lastSyncedAt: timestamp.nullable(),
  nextSyncAt: timestamp.nullable(),
  lastSyncError: z.string().nullable(),
});
export const accountsSchema = z.array(socialAccountSchema);
export const accountListSchema = z.array(
  socialAccountSchema.extend({
    traffic: platformTrafficSchema,
    grantedScopes: z.array(z.string()).nullable(),
    tokenExpiresAt: timestamp.nullable(),
  }),
);
export type AccountListItem = z.infer<typeof accountListSchema>[number];
export const disconnectResultSchema = z.strictObject({
  googleRevocationPending: z.boolean(),
});

export const oauthStartResponseSchema = z.object({
  authorizeUrl: httpUrlSchema,
});
export const minimumScheduleLeadMs = 0;
export const oauthStartQuerySchema = z.object({ accountId: id.optional() });

export const videoMimeTypeSchema = z.enum([
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);
export const thumbnailMaxBytes = 256 * 1024;
export const thumbnailMaxEdge = 640;
export const thumbnailMimeTypeSchema = z.enum(["image/jpeg", "image/webp"]);
const dimension = z.int().positive().max(2147483647);
export const thumbnailUploadInputSchema = z.strictObject({
  mimeType: thumbnailMimeTypeSchema,
  sizeBytes: z.int().positive().max(thumbnailMaxBytes),
  width: dimension.max(thumbnailMaxEdge),
  height: dimension.max(thumbnailMaxEdge),
});
export const mediaPresignSchema = z
  .strictObject({
    ownerId: id.optional(),
    originalFilename: z.string().trim().min(1).max(255),
    mimeType: videoMimeTypeSchema,
    sizeBytes: z.int().positive(),
    durationSeconds: z
      .number()
      .min(0.001)
      .max(999999999.999)
      .transform((value) => Math.round(value * 1000) / 1000)
      .optional(),
    width: dimension.optional(),
    height: dimension.optional(),
    thumbnail: thumbnailUploadInputSchema.optional(),
    uploadFingerprint: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .refine(
    ({ width, height }) => (width === undefined) === (height === undefined),
  );
export const mediaReservationSchema = z.object({
  mediaFileId: id,
  partSize: z.int().positive().optional(),
  uploadUrl: httpUrlSchema.optional(),
  thumbnailUpload: z
    .object({
      url: httpUrlSchema,
      headers: z.object({
        "Content-Type": thumbnailMimeTypeSchema,
        "If-None-Match": z.literal("*"),
      }),
      expiresIn: z.int().positive(),
    })
    .optional(),
});
export const mediaPreviewSchema = z.object({
  url: z.union([
    httpUrlSchema,
    z.string().startsWith("data:video/webm;base64,"),
  ]),
  expiresIn: z.int().positive(),
});
export const thumbnailBatchSize = 24;
export const thumbnailRequestSchema = z.strictObject({
  mediaFileIds: z
    .array(id.max(256))
    .min(1)
    .max(thumbnailBatchSize)
    .refine((ids) => new Set(ids).size === ids.length),
});
export const thumbnailResponseSchema = z.object({
  items: z
    .array(
      z.object({
        id,
        url: z.union([
          httpUrlSchema,
          z.string().regex(/^\/preview\/cover-\d+\.webp$/),
          z
            .string()
            .regex(/^data:image\/(?:jpeg|webp);base64,[A-Za-z0-9+/=]+$/),
        ]),
      }),
    )
    .max(thumbnailBatchSize),
  expiresIn: z.int().positive(),
});
export const mediaFileSchema = z.object({
  id,
  userId: id.nullable(),
  storageNodeId: id.nullable(),
  objectKey: z.string(),
  originalFilename: z.string(),
  mimeType: videoMimeTypeSchema,
  sizeBytes: count,
  durationSeconds: z.number().positive().nullable(),
  videoCodec: z.string().nullish(),
  audioCodec: z.string().nullish(),
  width: dimension.nullable(),
  height: dimension.nullable(),
  thumbnailKey: z.string().nullable(),
  thumbnailSizeBytes: count.nullable(),
  metadataStatus: mediaMetadataStatusSchema,
  status: mediaFileStatusSchema,
  expiresAt: timestamp.nullable(),
  deleteAfterAt: timestamp.nullable(),
  createdAt: timestamp,
});

export const publishCoverMimeSchema = z.enum(["image/jpeg", "image/png"]);
const mediaScheduleSchema = z.object({
  version: z.int().positive(),
  scheduleTimeZone: z.string().min(1).max(255).nullable(),
  id,
  scheduledAt: timestamp,
  status: z.literal(publishStatusSchema.enum.queued),
  targetAccounts: z.array(
    socialAccountSchema.pick({ id: true, displayName: true, platform: true }),
  ),
});
export const organizedMediaSchema = mediaFileSchema.extend(
  mediaExtraSchema.shape,
);
export const mediaListItemSchema = organizedMediaSchema.extend({
  owner: resourceOwnerSchema.optional(),
  scheduledJobs: z.array(mediaScheduleSchema),
});
export type MediaListItem = z.infer<typeof mediaListItemSchema>;

export const copyTextLimits = {
  title: 100,
  description: 2200,
  tags: 500,
} as const;
export const publishCopySchema = z.strictObject({
  title: z.string().trim().min(1).max(copyTextLimits.title),
  description: z.string().trim().max(copyTextLimits.description),
  tags: z.array(z.string().trim().min(1).max(50)).max(15),
});
export const tiktokVisibilitySchema = z.enum([
  "private",
  "friends",
  "followers",
  "public",
]);
export const youtubeVisibilitySchema = z.enum([
  "private",
  "unlisted",
  "public",
]);
export const youtubeCategorySchema = z.enum(["22", "24", "26", "27", "28"]);
const platform = platformSchema.enum;
const coverTimestampMs = z.int().min(0).max(2147483647).optional();
export const videoLanguages = z.enum([
  "zh",
  "en",
  "ja",
  "ko",
  "es",
  "fr",
  "de",
  "pt",
  "it",
  "ru",
  "hi",
  "ar",
  "vi",
  "th",
  "id",
  "ms",
  "nl",
  "tr",
  "pl",
  "fil",
  "yue",
]);
export const platformParamsSchema = z.strictObject({
  [platform.tiktok]: z
    .strictObject({
      visibility: tiktokVisibilitySchema,
      coverTimestampMs,
      isAigc: z.boolean().optional(),
      disableComments: z.boolean(),
      disableDuet: z.boolean(),
      disableStitch: z.boolean(),
      commercialContent: z.boolean().optional(),
      brandOrganic: z.boolean().optional(),
      brandContent: z.boolean().optional(),
      consentConfirmed: z.boolean().optional(),
    })
    .optional(),
  [platform.youtube]: z
    .strictObject({
      visibility: youtubeVisibilitySchema,
      coverTimestampMs,
      coverFileId: z.uuid().optional(),
      containsSyntheticMedia: z.boolean().optional(),
      notifySubscribers: z.boolean().optional(),
      embeddable: z.boolean().optional(),
      hasPaidProductPlacement: z.boolean().optional(),
      defaultLanguage: videoLanguages.optional(),
      defaultAudioLanguage: videoLanguages.optional(),
      categoryId: youtubeCategorySchema.optional(),
      madeForKids: z.boolean(),
    })
    .optional(),
});
export const youtubeDescriptionBytes = 5000;
const publishInputSchema = publishCopySchema.extend({
  title: z.string().trim().max(copyTextLimits.title),
  description: z.string().trim().max(youtubeDescriptionBytes),
  scheduledAt: timestamp.nullable(),
  platformParams: platformParamsSchema,
});
export const publishEditSchema = publishInputSchema.refine(
  ({ title, platformParams }) =>
    Boolean(title) || (!!platformParams.tiktok && !platformParams.youtube),
  { path: ["title"] },
);
export const coverStatusSchema = z.enum(["pending", "applied", "failed"]);
export const publicationSchema = publishCopySchema.extend({
  owner: resourceOwnerSchema.optional(),
  title: z.string().max(copyTextLimits.title),
  description: z.string().max(youtubeDescriptionBytes),
  id,
  userId: id,
  socialAccountId: id,
  mediaFileId: id,
  platform: platformSchema,
  platformParams: platformParamsSchema,
  status: publishStatusSchema,
  scheduledAt: timestamp,
  quotaDate: z.iso.date().nullable(),
  coverStatus: coverStatusSchema.nullish(),
  platformPostId: z.string().nullable(),
  platformPostUrl: httpUrlSchema.nullable(),
  errorCode: publicationErrorSchema.nullable(),
  errorMessage: z.string().nullable(),
  submissionCompletedAt: timestamp.nullish(),
  publishedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const aiFieldSchema = z.enum(["title", "description", "tags"]);
export const aiActionSchema = z.enum(["translate", "expand"]);
export const aiGenerateSchema = z
  .strictObject({
    field: aiFieldSchema,
    action: aiActionSchema,
    content: z.string().trim().min(1).max(copyTextLimits.description),
  })
  .refine(({ field, content }) => content.length <= copyTextLimits[field], {
    path: ["content"],
  });
export const aiTextSchema = z.strictObject({
  text: z.string().trim().min(1).max(copyTextLimits.description),
});
export type AiGenerateInput = z.infer<typeof aiGenerateSchema>;
export const aiSettingsSchema = z.strictObject({ aiEnabled: z.boolean() });

export type SocialAccount = z.infer<typeof socialAccountSchema>;
export type MediaFile = z.infer<typeof mediaFileSchema>;
export type Publication = z.infer<typeof publicationSchema>;
export type PublishCopy = z.infer<typeof publishCopySchema>;
export type PlatformParams = z.infer<typeof platformParamsSchema>;
export type PublishEdit = z.infer<typeof publishEditSchema>;
