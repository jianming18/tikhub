import { mockEnabled } from "@/lib/config";
import { syncStorageNode } from "@/mocks/admin-storage";
import { mockAdminRole, withMockSession } from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { syncNode } from "@/server/admin/storage";
import { okJson } from "@/server/http";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) =>
      okJson(await syncNode(id, admin.id), 202),
    );
  return withMockSession(
    (actor) => syncStorageNode(actor, id),
    mockAdminRole,
    202,
  );
}
