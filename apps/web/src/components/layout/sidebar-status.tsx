"use client";

import { IconDatabase } from "@tabler/icons-react";
import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@/components/shadcn/skeleton";
import { useDevSession } from "@/lib/dev-session";
import { formatBytes, formatR2Bytes } from "@/lib/overview-format";
import { QuotaProgress } from "../workspace/quota-progress";

export function SidebarStatus() {
  const t = useTranslations("Shell");
  const { role, profile, profileError } = useDevSession();
  if (!role) return null;
  const storageLimit =
    profile?.storageSummary?.totalCapacityBytes ??
    profile?.quotaTier?.maxStorageBytes;
  return (
    <div className="border-0 border-t border-solid border-border px-2 pt-3 wrap-anywhere">
      {profileError ? (
        <p className="text-muted-foreground m-0 text-xs" role="status">
          {t("quotaUnavailable")}
        </p>
      ) : profile && storageLimit !== undefined ? (
        <QuotaMeter
          label={t(
            profile.storageSummary ? "allBucketsStorageQuota" : "storageQuota",
          )}
          used={
            profile.storageSummary
              ? profile.storageSummary.usedBytes
              : profile.usage.storageBytes
          }
          limit={storageLimit}
          allBuckets={Boolean(profile.storageSummary)}
        />
      ) : (
        <div
          className="gap-2 flex min-w-0 flex-col"
          role="status"
          aria-label={t("loadingProfile")}
        >
          <Skeleton className="h-[15px]" />
          <Skeleton className="h-[15px]" />
        </div>
      )}
    </div>
  );
}

function QuotaMeter({
  label,
  used,
  limit,
  allBuckets,
}: {
  label: string;
  used: number;
  limit: number;
  allBuckets: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations("Shell");
  const formatSize = allBuckets ? formatR2Bytes : formatBytes;

  const value = t("quotaUsage", {
    used: formatSize(used, locale),
    limit: formatSize(limit, locale),
  });
  return (
    <div className="gap-[4px] flex min-w-0 flex-col">
      <div className="gap-[4px] flex min-w-0 flex-wrap items-center">
        <IconDatabase size={16} aria-hidden />
        <p className="font-semibold m-0 text-xs">{label}</p>
      </div>
      <p className="font-semibold m-0 text-xs">{value}</p>
      <QuotaProgress
        compact
        used={used}
        limit={limit}
        label={label}
        value={value}
      />
    </div>
  );
}
