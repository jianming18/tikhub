import { storageNodePatchSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { deleteNode, saveNode } from "@/server/admin/storage";
import { parseJsonBody } from "@/server/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return adminRoute(request, async (admin) =>
    saveNode(
      await parseJsonBody(request, storageNodePatchSchema),
      id,
      admin.id,
    ),
  );
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return adminRoute(request, async (admin) => deleteNode(id, admin.id));
}
