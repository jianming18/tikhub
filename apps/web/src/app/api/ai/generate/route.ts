import { aiGenerateSchema } from "@tikhub/shared";
import { generateCopy } from "@/server/ai";
import { parseJsonBody } from "@/server/http";
import { limitAiRequest } from "@/server/rate-limit";
import { userRoute } from "@/server/user-route";

export function POST(request: Request) {
  return userRoute(request, async ({ id }) => {
    const input = await parseJsonBody(request, aiGenerateSchema);
    await limitAiRequest(id);
    return generateCopy(input);
  });
}
