"use client";
import { IconLoader } from "@tabler/icons-react";
import type { accountListSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { BusinessError } from "@/components/workspace/workspace-ui";
import type { useWorkspaceQuery } from "@/lib/workspace-api";

export type PublishAccounts = ReturnType<
  typeof useWorkspaceQuery<typeof accountListSchema>
>;

export function AccountFeedback({ query }: { query: PublishAccounts }) {
  const t = useTranslations("Publish");
  if (query.data) return null;
  if (query.error)
    return <BusinessError title={t("accountsFailed")} error={query.error} />;
  return (
    <div className="flex min-w-0 items-center flex-wrap gap-2" role="status">
      <IconLoader className="motion-safe:animate-spin" />
      <div className="m-0 text-sm text-muted-foreground">
        {t("accountsLoading")}
      </div>
    </div>
  );
}
