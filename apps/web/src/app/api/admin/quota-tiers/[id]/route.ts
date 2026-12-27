import { quotaTierPatchSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { deleteTier, saveTier } from "@/server/admin/users";
import { parseJsonBody } from "@/server/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return adminRoute(request, async (admin) =>
    saveTier(await parseJsonBody(request, quotaTierPatchSchema), id, admin.id),
  );
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return adminRoute(request, async (admin) => deleteTier(id, admin.id));
}
