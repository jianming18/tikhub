import { aiDraftCandidatesInputSchema } from "@tikhub/shared";
import { requestDraftCandidates } from "@/server/ai-candidates";
import { parseJsonBody } from "@/server/http";
import { userRoute } from "@/server/user-route";

export function POST(request: Request) {
  return userRoute(request, async ({ id }) =>
    requestDraftCandidates(
      id,
      await parseJsonBody(request, aiDraftCandidatesInputSchema),
    ),
  );
}
