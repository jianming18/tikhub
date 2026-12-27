import { mockEnabled } from "@/lib/config";
import { getAiSettings } from "@/mocks/ai-actions";
import { mockGet } from "@/mocks/route";
import { aiAvailability } from "@/server/ai";
import { userRoute } from "@/server/user-route";

export function GET(request: Request) {
  return mockEnabled
    ? mockGet(getAiSettings)()
    : userRoute(request, aiAvailability);
}
