import { aiAvailability } from "@/server/ai";
import { userRoute } from "@/server/user-route";

export function GET(request: Request) {
  return userRoute(request, aiAvailability);
}
