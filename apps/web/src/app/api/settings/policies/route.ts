import { users } from "@tikhub/db";
import {
  ERROR_CODES,
  policyConsentSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { mockEnabled } from "@/lib/config";
import { webDb } from "@/server/database";
import { ApiFailure, errorJson, parseJsonBody } from "@/server/http";
import {
  currentPolicyRecord,
  needsPolicyConsent,
} from "@/server/policy-record";
import { lockUser } from "@/server/quota";
import { userRoute } from "@/server/user-route";

export function POST(request: Request) {
  if (mockEnabled)
    return errorJson(ERROR_CODES.NOT_FOUND, "Resource not found");
  return userRoute(
    request,
    async ({ id }) => {
      await parseJsonBody(request, policyConsentSchema);
      await webDb().transaction(async (tx) => {
        const user = await lockUser(tx, id);
        if (user.role !== userRoleSchema.enum.user)
          throw new ApiFailure(
            ERROR_CODES.FORBIDDEN,
            "Member account required",
          );
        if (needsPolicyConsent(user))
          await tx
            .update(users)
            .set(currentPolicyRecord())
            .where(eq(users.id, id));
      });
      return null;
    },
    { allowPendingConsent: true },
  );
}
