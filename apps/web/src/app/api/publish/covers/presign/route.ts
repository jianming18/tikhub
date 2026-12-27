import { publishCoverInputSchema } from "@tikhub/shared";
import { mockReserveCover } from "@/mocks/publish-covers";
import { reserveCover } from "@/server/publish-cover";
import { publishTargetMutation } from "@/server/publish-target-route";
export const POST = publishTargetMutation(
  publishCoverInputSchema,
  reserveCover,
  mockReserveCover,
);
