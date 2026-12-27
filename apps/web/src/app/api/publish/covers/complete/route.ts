import { publishCoverConfirmedSchema } from "@tikhub/shared";
import { mockConfirmCover } from "@/mocks/publish-covers";
import { completeCover } from "@/server/publish-cover";
import { publishTargetMutation } from "@/server/publish-target-route";
export const POST = publishTargetMutation(
  publishCoverConfirmedSchema,
  (owner, input) => completeCover(owner, input.coverFileId),
  mockConfirmCover,
);
