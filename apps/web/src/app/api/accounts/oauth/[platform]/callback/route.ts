import { ERROR_CODES, platformSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { errorJson } from "@/server/http";
import { finishOAuth } from "@/server/oauth";
import { parseInput, userRoute } from "@/server/user-route";

export function GET(
  request: Request,
  { params }: { params: Promise<{ platform: string }> },
) {
  return userRoute(request, async ({ id }) => {
    if (mockEnabled)
      return errorJson(ERROR_CODES.NOT_FOUND, "Resource not found");
    return finishOAuth(
      request,
      id,
      parseInput(platformSchema, (await params).platform),
    );
  });
}
