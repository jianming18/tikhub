import { mockEnabled } from "@/lib/config";
import { getHealth } from "@/mocks/client";
import { mockAdminRole, mockGet } from "@/mocks/route";
import { health } from "@/server/admin/ops";
import { adminRoute } from "@/server/admin/route";

const mockGET = mockGet(getHealth, mockAdminRole);
export function GET(request: Request) {
  return mockEnabled
    ? mockGET()
    : adminRoute(request, (admin) => health(admin.id));
}
