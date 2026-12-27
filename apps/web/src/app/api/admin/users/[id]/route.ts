import { adminUserUpdateSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { deleteAdminUser, updateAdminUser } from "@/mocks/admin-users";
import {
  mockAdminMutation,
  mockAdminRole,
  withMockSession,
} from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { deleteUser, updateUser } from "@/server/admin/users";
import { parseJsonBody } from "@/server/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) =>
      updateUser(
        id,
        await parseJsonBody(request, adminUserUpdateSchema),
        admin.id,
      ),
    );
  return mockAdminMutation(adminUserUpdateSchema, (actor, input) =>
    updateAdminUser(actor, id, input),
  )(request);
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) => deleteUser(id, admin.id));
  return withMockSession((actor) => deleteAdminUser(actor, id), mockAdminRole);
}
