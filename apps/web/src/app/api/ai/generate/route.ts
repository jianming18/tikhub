import { aiGenerateSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { generateCopy } from "@/mocks/ai-actions";
import { mockMutation } from "@/mocks/route";
import { generateCopy as generateActualCopy } from "@/server/ai";
import { parseJsonBody } from "@/server/http";
import { limitAiRequest } from "@/server/rate-limit";
import { userRoute } from "@/server/user-route";

const mockGenerate = mockMutation(aiGenerateSchema, generateCopy);

export function POST(request: Request) {
  if (mockEnabled) return mockGenerate(request);
  return userRoute(request, async ({ id }) => {
    const input = await parseJsonBody(request, aiGenerateSchema);
    await limitAiRequest(id);
    return generateActualCopy(input);
  });
}
