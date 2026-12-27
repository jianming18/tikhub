import { z } from "zod";
import { getOverview } from "@/mocks/client";
import { insightRoute } from "@/server/insights/route";
import { getOverview as actual } from "@/server/overview";

export function GET(request: Request) {
  return insightRoute(request, z.object({}), actual, getOverview);
}
