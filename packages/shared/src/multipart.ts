import { z } from "zod";
import { jobStatusSchema } from "./enums.js";

export const multipartThreshold = 16 * 1024 * 1024;
export const multipartChunkBytes = 8 * 1024 * 1024;
export function multipartPartSize(bytes: number) {
  return Math.max(multipartChunkBytes, Math.ceil(bytes / 10000));
}
const part = z.int().min(1).max(10000);
export const multipartRequestSchema = z.strictObject({ part: part.optional() });
export const multipartStatusSchema = z.object({
  uploaded: z.array(part).max(10000),
});
export const mediaPutRetrySchema = z.strictObject({ thumbnail: z.boolean() });
export const putSignatureSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
});
export const inspectionSchema = z.object({
  status: jobStatusSchema.nullable(),
  hasCover: z.boolean(),
});

// Prefix filtering alone cannot prove ownership. Accept only one exact match in a complete response.
export function unfinishedMultipart(
  key: string,
  page: {
    IsTruncated?: boolean;
    NextUploadIdMarker?: string;
    NextKeyMarker?: string;
    CommonPrefixes?: unknown[];
    Uploads?: { Key?: string; UploadId?: string }[];
  },
) {
  if (
    page.IsTruncated !== false ||
    page.NextUploadIdMarker ||
    page.NextKeyMarker ||
    page.CommonPrefixes?.length ||
    page.Uploads?.some((item) => !item.Key || !item.UploadId)
  )
    throw new Error("Incomplete multipart inventory");
  const matches = page.Uploads?.filter((item) => item.Key === key) ?? [];
  if (matches.length > 1) throw new Error("Ambiguous multipart inventory");
  return matches[0]?.UploadId;
}
