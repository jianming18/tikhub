import { platformSchema } from "@tikhub/shared";
import { finishOAuth } from "@/server/oauth";
import { parseInput, userRoute } from "@/server/user-route";

export function GET(
  request: Request,
  { params }: { params: Promise<{ platform: string }> },
) {
  return userRoute(request, async ({ id }) =>
    finishOAuth(
      request,
      id,
      parseInput(platformSchema, (await params).platform),
    ),
  );
}
