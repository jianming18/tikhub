import { adminRoute } from "@/server/admin/route";
import { recalibrateNodes } from "@/server/admin/storage";

export function POST(request: Request) {
  return adminRoute(request, (admin) => recalibrateNodes(admin.id));
}
