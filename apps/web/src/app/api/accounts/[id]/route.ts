import { accountPauseSchema } from "@tikhub/shared";
import { mockEnabled } from "@/lib/config";
import { unlinkAccount } from "@/mocks/account-actions";
import { mockAccountPause } from "@/mocks/account-governance";
import { withMockSession } from "@/mocks/route";
import { setAccountPause } from "@/server/account-governance";
import { unlinkAccount as realDELETE } from "@/server/accounts";
import { governanceMutation } from "@/server/governance-route";
import { userRoute } from "@/server/user-route";

async function mockDELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return withMockSession((actor) => unlinkAccount(actor, id));
}

export function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (mockEnabled) return mockDELETE(request, context);
  return userRoute(
    request,
    async (user) => realDELETE(user.id, (await context.params).id),
    { allowPendingConsent: true },
  );
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return governanceMutation(
    accountPauseSchema,
    (owner, input) => setAccountPause(owner, id, input.paused),
    (owner, input) => mockAccountPause(owner, id, input.paused),
  )(request);
}
