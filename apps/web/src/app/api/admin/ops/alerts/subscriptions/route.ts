import { listAlertSubscriptions } from "@/server/admin/alerts";
import { adminRoute } from "@/server/admin/route";

export function GET(request: Request) {
  return adminRoute(request, (admin) => listAlertSubscriptions(admin.id));
}
