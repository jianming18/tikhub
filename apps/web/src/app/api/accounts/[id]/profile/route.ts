import { accountProfilePatchSchema } from "@tikhub/shared";
import { mockProfileUpdate } from "@/mocks/account-governance";
import { updateAccountProfile } from "@/server/account-governance";
import { governanceMutation } from "@/server/governance-route";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return governanceMutation(
    accountProfilePatchSchema,
    (owner, input) => updateAccountProfile(owner, id, input),
    (owner, input) => mockProfileUpdate(owner, id, input),
  )(request);
}
