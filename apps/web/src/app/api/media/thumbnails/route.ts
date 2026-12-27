import { thumbnailRequestSchema } from "@tikhub/shared";
import { mockThumbnails } from "@/mocks/media-governance";
import { governanceMutation } from "@/server/governance-route";
import { thumbnailMedia } from "@/server/media-organization";

export const POST = governanceMutation(
  thumbnailRequestSchema,
  (owner, { mediaFileIds }) => thumbnailMedia(owner, mediaFileIds),
  (owner, { mediaFileIds }) => mockThumbnails(owner, mediaFileIds),
);
