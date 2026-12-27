import {
  accountDeleteSchema,
  ERROR_CODES,
  userRoleSchema,
} from "@tikhub/shared";
import { ApiFailure, parseJsonBody } from "@/server/http";
import { deleteUser } from "@/server/settings";
import { userRoute } from "@/server/user-route";

export function DELETE(request: Request) {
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
