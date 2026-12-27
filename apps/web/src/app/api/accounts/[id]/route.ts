import { accountPauseSchema } from "@tikhub/shared";
import { setAccountPause } from "@/server/account-governance";
import { unlinkAccount } from "@/server/accounts";
import { governanceMutation } from "@/server/governance-route";
import { userRoute } from "@/server/user-route";

export function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return userRoute(
    request,
    async (user) => unlinkAccount(user.id, (await context.params).id),
    { allowPendingConsent: true },
  );
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return governanceMutation(accountPauseSchema, (owner, input) =>
    setAccountPause(owner, id, input.paused),
  )(request);
}
