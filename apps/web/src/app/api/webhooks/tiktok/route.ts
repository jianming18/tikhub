import { handleApiError } from "@/server/http";
import { webLogger } from "@/server/log";
import { receiveTikTokWebhook } from "@/server/tiktok-webhook";

export async function POST(request: Request) {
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
