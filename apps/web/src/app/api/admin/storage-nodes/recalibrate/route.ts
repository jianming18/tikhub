import { mockEnabled } from "@/lib/config";
import { mockAdminRole, withMockSession } from "@/mocks/route";
import { ok } from "@/mocks/workspace";
import { adminRoute } from "@/server/admin/route";
import { recalibrateNodes } from "@/server/admin/storage";

export function POST(request: Request) {
  if (mockEnabled) return withMockSession(() => ok(null), mockAdminRole);
  return adminRoute(request, (admin) => recalibrateNodes(admin.id));
}
