import { mockAccountDetails } from "@/mocks/account-governance";
import { getAccountDetails } from "@/server/account-governance";
import { governanceRoute } from "@/server/governance-route";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return governanceRoute(
    request,
    (owner) => getAccountDetails(owner, id),
    (owner) => mockAccountDetails(owner, id),
  );
}
