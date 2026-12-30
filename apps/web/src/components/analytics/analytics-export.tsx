"use client";

import { userRoleSchema } from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useDevSession } from "@/lib/dev-session";
import { ReportExport } from "../workspace/report-export";
import { analyticsScope } from "./analytics-scope";

export function useAnalyticsScope() {
  const { role } = useDevSession();
  return analyticsScope(useSearchParams(), role === userRoleSchema.enum.admin);
}

export function AnalyticsExport() {
  const t = useTranslations("Analytics");
  const { videos } = useAnalyticsScope();
  return (
    <ReportExport
      label={t("videoCsv")}
      url={`/api/analytics/videos/export?${videos}`}
    />
  );
}
