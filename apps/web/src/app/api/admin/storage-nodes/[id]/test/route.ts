import { mockEnabled } from "@/lib/config";
import { testStorageNode } from "@/mocks/admin-storage";
import { mockAdminRole, withMockSession } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { checkNode } from "@/server/admin/storage";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled) return adminRoute(request, async () => checkNode(id));
  return withMockSession((actor) => testStorageNode(actor, id), mockAdminRole);
}
