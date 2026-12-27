import { errorCodeSchema } from "@tikhub/shared";
import { AccountsWorkspace } from "@/components/accounts/accounts-workspace";
import { WorkspaceScreen } from "@/components/workspace/workspace-ui";
import { workspaceMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => workspaceMetadata("accounts");

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<{
    oauthError?: string;
    account?: string;
  }>;
}) {
  const { oauthError, account } = await searchParams;
  const error = errorCodeSchema.safeParse(oauthError);
  return (
    <WorkspaceScreen page="accounts" headingInContent>
      <AccountsWorkspace
        key={typeof account === "string" ? account : ""}
        initialAccount={typeof account === "string" ? account : undefined}
        authorizationError={error.data}
      />
    </WorkspaceScreen>
  );
}
