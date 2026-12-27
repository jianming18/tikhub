import { adminLogsQuerySchema } from "@tikhub/shared";
import { mockAdminLogs } from "@/mocks/admin-insights";
import { listAdminLogs } from "@/server/admin/logs";
import { insightRoute } from "@/server/insights/route";

export function GET(request: Request) {
  return insightRoute(
    request,
    adminLogsQuerySchema,
    (admin, query) => listAdminLogs(admin.id, query),
    (actor, query) => mockAdminLogs(actor.userId, query),
    true,
  );
}
