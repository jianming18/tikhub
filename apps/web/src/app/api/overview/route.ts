import { z } from "zod";
import { insightRoute } from "@/server/insights/route";
import { getOverview } from "@/server/overview";

export function GET(request: Request) {
  return insightRoute(request, z.object({}), getOverview);
}
