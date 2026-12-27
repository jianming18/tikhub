import { bulkMoveSchema } from "@tikhub/shared";
import { mockMoveMedia } from "@/mocks/media-governance";
import { governanceMutation } from "@/server/governance-route";
import { moveMedia } from "@/server/media-organization";

export const POST = governanceMutation(
  bulkMoveSchema,
  moveMedia,
  mockMoveMedia,
);
