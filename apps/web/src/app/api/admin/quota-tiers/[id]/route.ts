import { quotaTierPatchSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { deleteQuotaTier, saveQuotaTier } from "@/mocks/admin-users";
import {
  mockAdminMutation,
  mockAdminRole,
  withMockSession,
} from "@/mocks/route";
import { adminRoute } from "@/server/admin/route";
import { deleteTier, saveTier } from "@/server/admin/users";
import { parseJsonBody } from "@/server/http";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) =>
      saveTier(
        await parseJsonBody(request, quotaTierPatchSchema),
        id,
        admin.id,
      ),
    );
  return mockAdminMutation(quotaTierPatchSchema, (actor, input) =>
    saveQuotaTier(actor, input, id),
  )(request);
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!mockEnabled)
    return adminRoute(request, async (admin) => deleteTier(id, admin.id));
  return withMockSession((actor) => deleteQuotaTier(actor, id), mockAdminRole);
}
