"use client";

import { ERROR_CODES, overviewSchema } from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shadcn/sections";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { AnalyticsDashboard } from "./analytics-dashboard";
import { DashboardInsights } from "./dashboard-insights";

export function OverviewDashboard() {
  const { userId } = useDevSession();
  const analytics = useSearchParams().get("view") === "analytics";
  if (analytics && userId) return <AnalyticsDashboard key={userId} />;
  return <OverviewHome analytics={analytics} />;
}
function OverviewHome({ analytics }: { analytics: boolean }) {
  const t = useTranslations("Overview");
  const { userId } = useDevSession();
  const a = useTranslations("Analytics");
  const overview = useWorkspaceQuery(
    userId ? "/api/overview" : null,
    overviewSchema,
    userId ?? 0,
  );
  if (!userId) {
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <PageHeader
          title={analytics ? a("title") : t("title")}
          description={analytics ? undefined : t("description")}
        />
        <BusinessError error={ERROR_CODES.UNAUTHORIZED} />
      </div>
    );
  }
  return (
    <div className="gap-6 flex min-w-0 flex-col">
      <h1 className="sr-only">{t("title")}</h1>
      <DashboardInsights
        data={overview.data}
        key={userId}
        summary={
          overview.error ? <BusinessError error={overview.error} /> : null
        }
      />
    </div>
  );
}
