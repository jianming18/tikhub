import { publishCoverInputSchema } from "@tikhub/shared";
import { reserveCover } from "@/server/publish-cover";
import { publishTargetMutation } from "@/server/publish-target-route";
export const POST = publishTargetMutation(
  publishCoverInputSchema,
  reserveCover,
);
