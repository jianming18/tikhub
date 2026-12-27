import { mockEnabled } from "@/lib/config";
import { getAdminOverview } from "@/mocks/client";
import { mockAdminRole, mockGet } from "@/mocks/route";
import { cachedAdminOverview } from "@/server/admin/metrics";
import { adminRoute } from "@/server/admin/route";

const mockGET = mockGet(getAdminOverview, mockAdminRole);
export function GET(request: Request) {
  return mockEnabled
    ? mockGET()
    : adminRoute(request, () => cachedAdminOverview());
}
