import { health } from "@/server/admin/ops";
import { adminRoute } from "@/server/admin/route";

export function GET(request: Request) {
  return adminRoute(request, (admin) => health(admin.id));
}
