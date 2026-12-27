import { z } from "zod";
import {
  type Platform,
  platformSchema,
  socialAccountStatusSchema,
} from "./enums.js";
import type { PublishTargetEdit } from "./publish-targets.js";
import {
  type AccountListItem,
  type MediaFile,
  platformParamsSchema,
  publishCoverMimeSchema,
  type SocialAccount,
  tiktokVisibilitySchema,
  youtubeDescriptionBytes,
} from "./workspace.js";

export const creatorInfoSchema = z.object({
  nickname: z.string().min(1),
  visibility: z.array(tiktokVisibilitySchema),
  commentDisabled: z.boolean(),
  duetDisabled: z.boolean(),
  stitchDisabled: z.boolean(),
  maxDurationSeconds: z.int().positive(),
});
export type CreatorInfo = z.infer<typeof creatorInfoSchema>;
export const uploadScopes = {
  [platformSchema.enum.tiktok]: "video.publish",
  [platformSchema.enum.youtube]:
    "https://www.googleapis.com/auth/youtube.upload",
};
export function canUpload(platform: Platform, scopes: string[] | null) {
  return !!scopes?.includes(uploadScopes[platform]);
}

export function canSelectForPublishing(
  account: SocialAccount & Partial<Pick<AccountListItem, "grantedScopes">>,
) {
  return (
    !account.paused &&
    account.status === socialAccountStatusSchema.enum.active &&
    canUpload(account.platform, account.grantedScopes ?? null)
  );
}

type VideoCheck = "dimensions" | "encoding" | "size" | "metadata";

export function tiktokMediaChecks(
  file: Pick<
    MediaFile,
    "width" | "height" | "videoCodec" | "sizeBytes" | "durationSeconds"
  >,
) {
  const issues: VideoCheck[] = [];
  if (!file.width || !file.height || !file.videoCodec || !file.durationSeconds)
    issues.push("metadata");
  if ([file.width, file.height].some((d) => d != null && (d < 360 || d > 4096)))
    issues.push("dimensions");
  if (
    file.videoCodec &&
    !["h264", "hevc", "h265", "vp8", "vp9"].includes(
      file.videoCodec.toLowerCase().replace(".", ""),
    )
  )
    issues.push("encoding");
  if (file.sizeBytes > 4 * 1024 ** 3) issues.push("size");
  return issues;
}

export function allowsPaidPartnership(
  visibility?: CreatorInfo["visibility"][number],
) {
  return (
    visibility === tiktokVisibilitySchema.enum.public ||
    visibility === tiktokVisibilitySchema.enum.friends
  );
}
export function youtubeTextErrors(title: string, description: string) {
  const invalid: string[] = [];
  if (!title.trim() || title.length > 100 || /[<>]/.test(title))
    invalid.push("copy.title");
  if (
    /[<>]/.test(description) ||
    new TextEncoder().encode(description).length > youtubeDescriptionBytes
  )
    invalid.push("copy.description");
  return invalid;
}
export const captionLimit = 2200;
export function youtubeTagLength(tags: string[]) {
  return tags.map((tag) => (tag.includes(" ") ? `"${tag}"` : tag)).join(",")
    .length;
}
export function tiktokText(
  caption?: string | null,
  hashtags?: string[] | null,
) {
  return [caption, ...(hashtags ?? []).map((tag) => `#${tag}`)]
    .filter(Boolean)
    .join(" ");
}

export function publishFields(
  platform: Platform,
  platformParams: PublishTargetEdit["platformParams"],
  copy: {
    title?: string | null;
    description?: string | null;
    caption?: string | null;
    hashtags?: string[] | null;
    tags?: string[] | null;
  } | null,
  duration?: number | null,
  creator?: CreatorInfo,
) {
  const fields = new Set<string>();
  const parsed = platformParamsSchema.shape[platform]
    .unwrap()
    .safeParse(platformParams[platform] ?? {});
  if (!parsed.success)
    for (const { path } of parsed.error.issues)
      fields.add(`platformParams.${platform}.${path.join(".")}`);
  const frame = platformParams[platform]?.coverTimestampMs;
  if (frame != null && (!duration || frame >= duration * 1000))
    fields.add(`platformParams.${platform}.coverTimestampMs`);
  if (platform === platformSchema.enum.youtube) {
    if (platformParams.youtube?.coverFileId && frame != null)
      fields.add("platformParams.youtube.coverFileId");
    for (const field of youtubeTextErrors(
      copy?.title ?? "",
      copy?.description ?? "",
    ))
      fields.add(field);
    const tags = copy?.tags ?? [];
    if (youtubeTagLength(tags) > 500) fields.add("copy.tags");
  } else {
    const p = platformParams.tiktok;
    if (p?.commercialContent !== Boolean(p?.brandContent || p?.brandOrganic))
      fields.add("platformParams.tiktok.commercialContent");
    if (p?.brandContent && !allowsPaidPartnership(p.visibility))
      fields.add("platformParams.tiktok.visibility");
    if (tiktokText(copy?.caption, copy?.hashtags).length > captionLimit)
      fields.add("copy.caption");
    if (duration === null) fields.add("mediaFileId");
    if (creator) {
      if (!p?.visibility || !creator.visibility.includes(p.visibility))
        fields.add("platformParams.tiktok.visibility");
      if (!duration || duration > creator.maxDurationSeconds)
        fields.add("mediaFileId");
      if (!p?.disableComments && creator.commentDisabled)
        fields.add("platformParams.tiktok.disableComments");
      if (!p?.disableDuet && creator.duetDisabled)
        fields.add("platformParams.tiktok.disableDuet");
      if (!p?.disableStitch && creator.stitchDisabled)
        fields.add("platformParams.tiktok.disableStitch");
    }
  }
  return [...fields];
}

export const publishCoverBytes = 2 * 1024 * 1024;
export const publishCoverInputSchema = z.strictObject({
  mediaFileId: z.string().min(1).max(255),
  mimeType: publishCoverMimeSchema,
  sizeBytes: z.int().positive().max(publishCoverBytes),
});
export const publishCoverReservationSchema = z.object({
  coverFileId: z.uuid(),
  uploadUrl: z.url().nullable(),
});
export const publishCoverConfirmedSchema = z.object({ coverFileId: z.uuid() });
