import {
  accountDeleteSchema,
  ERROR_CODES,
  userRoleSchema,
} from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { clearMockSession } from "@/lib/dev-session-server";
import { deleteAccount } from "@/mocks/account-actions";
import { mockMutation } from "@/mocks/route";
import { ApiFailure, parseJsonBody } from "@/server/http";
import { deleteUser } from "@/server/settings";
import { userRoute } from "@/server/user-route";

const mockDelete = mockMutation(
  accountDeleteSchema,
  (actor, { email }) => deleteAccount(actor, email),
  clearMockSession,
);

export function DELETE(request: Request) {
  if (mockEnabled) return mockDelete(request);
  return userRoute(
    request,
    async ({ id, role }) => {
      if (role === userRoleSchema.enum.admin)
        throw new ApiFailure(
          ERROR_CODES.CANNOT_MODIFY_ADMIN,
          "Administrator cannot be deleted",
        );
      const { email } = await parseJsonBody(request, accountDeleteSchema);
      return deleteUser(id, email);
    },
    { allowPendingConsent: true },
  );
}
