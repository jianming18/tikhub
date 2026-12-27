"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { ReportExport } from "../workspace/report-export";
import { analyticsScope } from "./analytics-scope";

export function useAnalyticsScope() {
  return analyticsScope(useSearchParams());
}

export function AnalyticsExport() {
  const t = useTranslations("Analytics");
  const { videos } = useAnalyticsScope();
  return (
    <ReportExport
      label={t("videoCsv")}
      url={`/api/overview/videos/export?${videos}`}
    />
  );
}
