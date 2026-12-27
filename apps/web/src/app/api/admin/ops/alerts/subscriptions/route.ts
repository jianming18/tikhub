import { mockEnabled } from "@/lib/config";
import { mockSubscriptions } from "@/mocks/admin-insights";
import { mockAdminRole, withMockSession } from "@/mocks/route";
import { listAlertSubscriptions } from "@/server/admin/alerts";
import { adminRoute } from "@/server/admin/route";

export function GET(request: Request) {
  return mockEnabled
    ? withMockSession((actor) => mockSubscriptions(actor.userId), mockAdminRole)
    : adminRoute(request, (admin) => listAlertSubscriptions(admin.id));
}
