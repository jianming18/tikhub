import { ERROR_CODES } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { errorJson, handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { receiveTikTokWebhook } from "@/server/tiktok-webhook";

export async function POST(request: Request) {
  if (mockEnabled)
    return errorJson(ERROR_CODES.FORBIDDEN, "Webhook unavailable", 403);
  try {
    await receiveTikTokWebhook(request);
    return new Response(null, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleApiError(error, webLogger);
  }
}
