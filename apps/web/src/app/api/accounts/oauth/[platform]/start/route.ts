import { oauthStartQuerySchema, platformSchema } from "@tikhub/shared";
import { assertAuthOrigin } from "@/server/auth-response";
import { startOAuth } from "@/server/oauth";
import { parseInput, queryInput, userRoute } from "@/server/user-route";

export function GET(
  request: Request,
  { params }: { params: Promise<{ platform: string }> },
) {
  return userRoute(request, async ({ id }) => {
    await assertAuthOrigin(request);
    const platform = parseInput(platformSchema, (await params).platform);
    return startOAuth(
      id,
      platform,
      queryInput(request, oauthStartQuerySchema).accountId,
      request.headers.get("accept") === "application/json",
    );
  });
}
