import { adminUserUpdateSchema } from "@tikhub/shared";
import { adminRoute } from "@/server/admin/route";
import { deleteUser, updateUser } from "@/server/admin/users";
import { parseJsonBody } from "@/server/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return adminRoute(request, async (admin) =>
    updateUser(
      id,
      await parseJsonBody(request, adminUserUpdateSchema),
      admin.id,
    ),
  );
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return adminRoute(request, async (admin) => deleteUser(id, admin.id));
}
