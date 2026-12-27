"use client";

import {
  type AdminSettings,
  adminSettingsSchema,
  platformMetricsSchema,
} from "@tikhub/shared";
import type { ReactNode } from "react";
import { AdminSystemSettings } from "@/features/admin/settings/RuntimeForm";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { AdminConnectionSettings } from "./admin-connections";
import { AdminSiteSettings } from "./admin-settings";
import { AdminTour } from "./admin-tour";
import { AdminListState } from "./admin-ui";

export function AdminSettingsPanels({
  alerts,
}: {
  alerts: (initial: AdminSettings["alertSubscriptions"]) => ReactNode;
}) {
  const settings = useWorkspaceQuery(
    "/api/admin/settings",
    adminSettingsSchema,
  );
  // 与设置接口并行启动请求，避免等 settings 返回才挂载 SiteOverview 造成串行瀑布；
  // 同一 queryKey 会由 TanStack Query 自动去重并供 SiteOverview 直接读取缓存。
  useWorkspaceQuery("/api/admin/ops/metrics/platforms", platformMetricsSchema);
  const data = settings.data;
  return (
    <div className="@container flex min-w-0 flex-col gap-4 [&_[id=settings-alerts]_details]:border-t [&_[id=settings-alerts]_details]:border-solid [&_[id=settings-alerts]_details]:border-border [&_[id=settings-alerts]_details]:py-2.5 [&_[id^=settings-]]:min-w-0 [&_[id^=settings-]]:focus-visible:outline-2 [&_[id^=settings-]]:focus-visible:outline-offset-[3px] [&_[id^=settings-]]:focus-visible:outline-focus [&_button:not([role=switch])]:min-h-9 [&_summary]:min-h-9">
      <div className="flex min-w-0 flex-col gap-4" id="settings-general">
        <AdminListState {...settings} empty={false} />
        {data && (
          <AdminSiteSettings
            initial={data}
            registration={<AdminSystemSettings initial={data} general />}
            tour={<AdminTour initial={data.tour} />}
          />
        )}
      </div>
      {data && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @min-[54rem]:grid-cols-2 @min-[54rem]:items-start">
          {(["ai", "smtp"] as const).map((service) => (
            <div key={service} id={`settings-${service}`} tabIndex={-1}>
              <AdminConnectionSettings service={service} initial={data} />
            </div>
          ))}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-4">
        {data && (
          <>
            <div id="settings-schedule" tabIndex={-1}>
              <AdminSystemSettings initial={data} />
            </div>
            <div id="settings-alerts" tabIndex={-1}>
              {alerts(data.alertSubscriptions)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
