"use client";

import { ERROR_CODES, type OverviewData, overviewSchema } from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shadcn/sections";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { fetchApi } from "@/lib/api-fetch";
import { useDevSession } from "@/lib/dev-session";
import type { WorkspaceError } from "@/lib/workspace-api";
import { AnalyticsDashboard } from "./analytics-dashboard";
import { DashboardInsights } from "./dashboard-insights";

type Result =
  | { key: string; data: OverviewData }
  | { key: string; error: WorkspaceError };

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
  const [response, setResponse] = useState<Result>();
  const requestKey = userId ?? "";
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetchApi("/api/overview", overviewSchema, {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setResponse(
            response.ok
              ? { key: requestKey, data: response.data }
              : { key: requestKey, error: response.error.code },
          );
        }
      } catch {
        if (!controller.signal.aborted)
          setResponse({ key: requestKey, error: "NETWORK" });
      }
    }
    void read();
    return () => controller.abort();
  }, [requestKey, userId]);

  const result = response?.key === requestKey ? response : undefined;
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
        data={result && "data" in result ? result.data : undefined}
        key={userId}
        summary={
          result && "error" in result ? (
            <BusinessError error={result.error} />
          ) : null
        }
      />
    </div>
  );
}
