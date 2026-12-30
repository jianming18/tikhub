"use client";

import { type InsightMetric, kpiStatusSchema } from "@tikhub/shared";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/shadcn/sections";
import {
  BusinessError,
  BusinessLoading,
  PlatformBadge,
} from "@/components/workspace/workspace-ui";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatMetric } from "@/lib/overview-format";
import type { WorkspaceError } from "@/lib/workspace-api";

export function InsightState({
  error,
  loading,
  empty,
}: {
  error?: WorkspaceError;
  loading: boolean;
  reload?: () => void;
  empty?: string;
}) {
  if (error) return <BusinessError error={error} />;
  if (loading) return <BusinessLoading />;
  return empty ? <EmptyState>{empty}</EmptyState> : null;
}

export function MetricValue({ metric }: { metric: InsightMetric }) {
  const format = useFormatter();
  const locale = useLocale();
  const { timestamp } = useDisplayDates();
  const t = useTranslations("Insights");
  const exact =
    metric.status === kpiStatusSchema.enum.available
      ? format.number(metric.value)
      : undefined;
  const value =
    metric.status === kpiStatusSchema.enum.available
      ? formatMetric(metric.value, locale, true)
      : t(`states.${metric.status}`);
  return (
    <div className="min-w-0 gap-[2px] flex min-w-0 flex-col">
      <p className="font-semibold m-0 text-sm" title={exact}>
        {value}
      </p>
      {metric.collectedAt && (
        <p className="text-foreground m-0 text-xs">
          {timestamp(metric.collectedAt)}
        </p>
      )}
    </div>
  );
}

export { PlatformBadge };

export function CoverageLine({
  coverage,
}: {
  coverage: {
    availableFrom: string | null;
    availableTo: string | null;
    lastSyncedAt: string | null;
  };
}) {
  const t = useTranslations("Insights");
  const format = useFormatter();
  const { timestamp } = useDisplayDates();
  const day = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: "medium", timeZone: "UTC" });
  return (
    <div className="gap-3 flex min-w-0 flex-wrap items-center">
      <p className="text-foreground m-0 text-xs">
        {t("coverage", {
          from: coverage.availableFrom
            ? day(coverage.availableFrom)
            : t("unavailable"),
          to: coverage.availableTo
            ? day(coverage.availableTo)
            : t("unavailable"),
        })}
      </p>
      <p className="text-foreground m-0 text-xs">
        {t("lastSynced", {
          date: coverage.lastSyncedAt
            ? timestamp(coverage.lastSyncedAt)
            : t("unavailable"),
        })}
      </p>
    </div>
  );
}
