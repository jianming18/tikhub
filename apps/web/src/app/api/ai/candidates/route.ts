import { aiCandidatesInputSchema } from "@tikhub/shared";
import { requestCandidates } from "@/server/ai-candidates";
import { parseJsonBody } from "@/server/http";
import { userRoute } from "@/server/user-route";

export function POST(request: Request) {
  return userRoute(request, async ({ id }) =>
    requestCandidates(
      id,
      await parseJsonBody(request, aiCandidatesInputSchema),
    ),
  );
}
