import { storageNodePatchSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { deleteStorageNode, saveStorageNode } from "@/mocks/admin-storage";
import {
  mockAdminMutation,
  mockAdminRole,
  withMockSession,
} from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { deleteNode, saveNode } from "@/server/admin/storage";
import { parseJsonBody } from "@/server/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) =>
      saveNode(
        await parseJsonBody(request, storageNodePatchSchema),
        id,
        admin.id,
      ),
    );
  return mockAdminMutation(storageNodePatchSchema, (actor, input) =>
    saveStorageNode(actor, input, id),
  )(request);
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) => deleteNode(id, admin.id));
  return withMockSession(
    (actor) => deleteStorageNode(actor, id),
    mockAdminRole,
  );
}
