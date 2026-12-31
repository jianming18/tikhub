"use client";

import { ERROR_CODES, type OverviewData, utcHourStart } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import { TickerDashboard } from "./ticker-dashboard";
import { HOUR_MS } from "./ticker-schedule";
import { useTickerData } from "./use-ticker-data";

function emptyOverview(now = new Date()): OverviewData {
  const currentHour = utcHourStart(now).getTime();
  const change = () => ({ value: null, percent: null });
  const platform = () => ({
    views: null,
    newViews: null,
    change: change(),
    totalNewViews: null,
  });
  return {
    hours: Array.from({ length: 24 }, (_, index) => ({
      hour: new Date(currentHour - (23 - index) * HOUR_MS).toISOString(),
      current: index === 23,
      views: null,
      newViews: null,
      change: change(),
      platforms: {
        tiktok: { views: null, newViews: null },
        youtube: { views: null, newViews: null },
      },
    })),
    summary: {
      views: null,
      newViews: null,
      change: change(),
      totalNewViews: null,
      updatedAt: null,
      currentHourPending: false,
    },
    platforms: {
      tiktok: platform(),
      youtube: platform(),
    },
  };
}

export function OverviewDashboard() {
  const t = useTranslations("Overview.ticker");
  const { userId } = useDevSession();
  const ticker = useTickerData(userId);
  const hour = utcHourStart(new Date()).getTime();
  const empty = useMemo(() => emptyOverview(new Date(hour)), [hour]);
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
      <TickerDashboard
        key={userId}
        data={ticker.data ?? empty}
        error={ticker.error}
        nextAt={ticker.nextAt}
      />
    </div>
  );
}
