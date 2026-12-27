import { ERROR_CODES } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { errorJson, handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { youtubeCallback } from "@/server/youtube/callback";

async function handle(
  request: Request,
  context: { params: Promise<{ callbackId: string }> },
) {
  if (mockEnabled)
    return errorJson(ERROR_CODES.FORBIDDEN, "Webhook unavailable", 403);
  try {
    const { callbackId } = await context.params;
    const challenge = await youtubeCallback(request, callbackId);
    return new Response(challenge, {
      status: challenge === null ? 204 : 200,
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}

export { handle as GET, handle as POST };
