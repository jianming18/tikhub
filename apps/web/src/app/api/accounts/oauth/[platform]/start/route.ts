import {
  ERROR_CODES,
  oauthStartQuerySchema,
  platformSchema,
} from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { startOAuth } from "@/mocks/account-actions";
import { mockMutation } from "@/mocks/route";
import { failure } from "@/mocks/workspace";
import { assertAuthOrigin } from "@/server/auth-response";
import { errorJson } from "@/server/http";
import { startOAuth as startPlatformOAuth } from "@/server/oauth";
import { parseInput, queryInput, userRoute } from "@/server/user-route";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ platform: string }> },
) {
  if (!mockEnabled)
    return userRoute(request, () =>
      errorJson(ERROR_CODES.NOT_FOUND, "Resource not found"),
    );
  const platform = platformSchema.safeParse((await params).platform);
  return mockMutation(oauthStartQuerySchema, (actor, { accountId }) =>
    platform.success
      ? startOAuth(actor, platform.data, accountId)
      : failure(ERROR_CODES.VALIDATION_ERROR, "Unsupported platform"),
  )(request);
}

export function GET(
  request: Request,
  { params }: { params: Promise<{ platform: string }> },
) {
  return userRoute(request, async ({ id }) => {
    if (mockEnabled)
      return errorJson(ERROR_CODES.NOT_FOUND, "Resource not found");
    await assertAuthOrigin(request);
    const platform = parseInput(platformSchema, (await params).platform);
    return startPlatformOAuth(
      id,
      platform,
      queryInput(request, oauthStartQuerySchema).accountId,
      request.headers.get("accept") === "application/json",
    );
  });
}
