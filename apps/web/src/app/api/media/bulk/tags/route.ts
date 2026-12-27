import { bulkTagsSchema } from "@tikhub/shared";
import { mockTagMedia } from "@/mocks/media-governance";
import { governanceMutation } from "@/server/governance-route";
import { tagMedia } from "@/server/media-organization";

export const POST = governanceMutation(bulkTagsSchema, tagMedia, mockTagMedia);
