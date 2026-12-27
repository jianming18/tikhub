import { cachedAdminOverview } from "@/server/admin/metrics";
import { adminRoute } from "@/server/admin/route";

export function GET(request: Request) {
  return adminRoute(request, () => cachedAdminOverview());
}
