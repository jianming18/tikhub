import { weeklyQuerySchema } from "@tikhub/shared";
import { insightRoute } from "@/server/insights/route";
import { getWeeklyReport } from "@/server/insights/weekly";

export function GET(request: Request) {
  return insightRoute(request, weeklyQuerySchema, (user, query) =>
    getWeeklyReport(user.id, query),
  );
}
