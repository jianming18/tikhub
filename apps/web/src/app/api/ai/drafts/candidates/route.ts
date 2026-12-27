import { aiDraftCandidatesInputSchema } from "@tikhub/shared";
import { mockDraftCandidates } from "@/mocks/ai-candidates";
import { requestDraftCandidates } from "@/server/ai-candidates";
import { publishTargetMutation } from "@/server/publish-target-route";

export const POST = publishTargetMutation(
  aiDraftCandidatesInputSchema,
  requestDraftCandidates,
  mockDraftCandidates,
);
