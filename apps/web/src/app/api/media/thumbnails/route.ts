import { thumbnailRequestSchema } from "@tikhub/shared";
import { governanceMutation } from "@/server/governance-route";
import { thumbnailMedia } from "@/server/media-organization";

export const POST = governanceMutation(
  thumbnailRequestSchema,
  (owner, { mediaFileIds }) => thumbnailMedia(owner, mediaFileIds),
);
