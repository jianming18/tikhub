import { aiCandidatesInputSchema } from "@tikhub/shared";
import { requestCandidates } from "@/server/ai-candidates";
import { publishTargetMutation } from "@/server/publish-target-route";

export const POST = publishTargetMutation(
  aiCandidatesInputSchema,
  requestCandidates,
);
