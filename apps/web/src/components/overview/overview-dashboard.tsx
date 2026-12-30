"use client";

import { ERROR_CODES } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import { OverviewSkeleton } from "./overview-skeleton";
import { TickerDashboard } from "./ticker-dashboard";
import { useTickerData } from "./use-ticker-data";

export function OverviewDashboard() {
  const t = useTranslations("Overview.ticker");
  const { userId } = useDevSession();
  const ticker = useTickerData(userId);
  if (!userId) {
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="sr-only">{t("title")}</h1>
        <BusinessError error={ERROR_CODES.UNAUTHORIZED} />
      </div>
    );
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <h1 className="sr-only">{t("title")}</h1>
      {!ticker.data || ticker.data.summary.views === null ? (
        <OverviewSkeleton />
      ) : (
        <TickerDashboard
          key={userId}
          data={ticker.data}
          error={ticker.error}
          nextAt={ticker.nextAt}
        />
      )}
    </div>
  );
}
