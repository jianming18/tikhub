"use client";

import {
  IconBell,
  IconDatabase,
  IconTool,
  IconUsers,
} from "@tabler/icons-react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import {
  adminHealthSchema,
  adminLogsResultSchema,
  adminOverviewSchema,
  adminSettingsSchema,
  adminUserSchema,
  paginatedDataSchema,
  platformMetricsSchema,
} from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { SelectField } from "@/components/shadcn/editor-fields";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/shadcn/tabs";
import { AdminLogCenter } from "@/features/admin/logs/LogsPage";
import { storageNodesSchema } from "@/features/admin/storage/StorageNodes";
import { AdminStorage } from "@/features/admin/storage/StoragePage";
import { AdminUsers } from "@/features/admin/users/UsersPage";
import { useDevSession } from "@/lib/dev-session";
import { prefetchWorkspaceQuery, useWorkspaceQuery } from "@/lib/workspace-api";
import { AdminAlerts } from "./admin-alerts";
import { AdminHealthBar } from "./admin-health";
import { AdminSettingsPanels } from "./admin-panels";
import {
  type AdminSectionKey,
  parseAdminTab,
  sections,
} from "./admin-sections";
import { tiersSchema } from "./admin-tiers";
import { useChartQuery } from "./chart-state";

const adminUsersPageSchema = paginatedDataSchema(adminUserSchema);

function prefetchAdminTab(
  queryClient: QueryClient,
  key: AdminSectionKey,
  revision: number,
) {
  switch (key) {
    case "users":
      prefetchWorkspaceQuery(
        queryClient,
        "/api/admin/overview",
        adminOverviewSchema,
        revision,
      );
      prefetchWorkspaceQuery(
        queryClient,
        "/api/admin/users?sort=newest&page=1&pageSize=8",
        adminUsersPageSchema,
      );
      prefetchWorkspaceQuery(
        queryClient,
        "/api/admin/quota-tiers",
        tiersSchema,
      );
      return;
    case "storage":
      prefetchWorkspaceQuery(
        queryClient,
        "/api/admin/storage-nodes",
        storageNodesSchema,
      );
      return;
    case "logs":
      prefetchWorkspaceQuery(
        queryClient,
        "/api/admin/ops/logs?level=all&kind=all&page=1&pageSize=20",
        adminLogsResultSchema,
        revision,
      );
      return;
    case "settings":
      prefetchWorkspaceQuery(
        queryClient,
        "/api/admin/settings",
        adminSettingsSchema,
      );
      prefetchWorkspaceQuery(
        queryClient,
        "/api/admin/ops/metrics/platforms",
        platformMetricsSchema,
      );
      return;
  }
}

const icons = {
  users: IconUsers,
  storage: IconDatabase,
  settings: IconTool,
  logs: IconBell,
};

export function AdminWorkspace() {
  const { userId } = useDevSession();
  const queryClient = useQueryClient();
  const previousUser = useRef(userId);
  useEffect(() => {
    if (previousUser.current !== userId) {
      previousUser.current = userId;
      queryClient.clear();
    }
  }, [userId, queryClient]);
  return <AdminDashboard key={userId} />;
}

function AdminNavigation({
  tab,
  revision,
  changeTab,
}: {
  tab: AdminSectionKey | null;
  revision: number;
  changeTab: (tab: AdminSectionKey | null) => void;
}) {
  const labels = useTranslations("AdminInsights.dashboard");
  const t = useTranslations("Admin");
  const queryClient = useQueryClient();
  const hoverTimer = useRef<number | undefined>(undefined);
  const cancelPrefetch = useCallback(() => {
    if (hoverTimer.current !== undefined) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = undefined;
    }
  }, []);
  const prefetch = useCallback(
    (key: AdminSectionKey) => {
      if (key === (tab ?? "users")) return;
      prefetchAdminTab(queryClient, key, revision);
    },
    [queryClient, revision, tab],
  );
  const schedulePrefetch = useCallback(
    (key: AdminSectionKey) => {
      cancelPrefetch();
      if (key === (tab ?? "users")) return;
      hoverTimer.current = window.setTimeout(() => {
        hoverTimer.current = undefined;
        prefetch(key);
      }, 100);
    },
    [cancelPrefetch, prefetch, tab],
  );
  useEffect(() => cancelPrefetch, [cancelPrefetch]);
  const entries = sections.map((value) => ({
    value,
    label: t(`tabs.${value}`),
  }));
  const navigation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = navigation.current;
    const active = list?.querySelector<HTMLElement>(
      `[data-section="${tab ?? "users"}"]`,
    );
    if (!list || !active) return;
    const reveal = () => {
      if (!list.clientWidth) return;
      const start = active.offsetLeft;
      const end = start + active.offsetWidth;
      if (start < list.scrollLeft) list.scrollLeft = start;
      else if (end > list.scrollLeft + list.clientWidth)
        list.scrollLeft = end - list.clientWidth;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    observer.observe(active);
    return () => observer.disconnect();
  }, [tab]);

  return (
    <>
      <SelectField
        className="hidden sm:hidden"
        label={t("sections")}
        value={tab ?? "users"}
        options={entries}
        onChange={(value) => changeTab(parseAdminTab(value))}
      />
      <h1 className="sr-only">{labels("title")}</h1>
      <TabsList
        className="sticky top-[var(--app-shell-header-offset)] z-[5] hidden flex-nowrap overflow-x-auto rounded-t-[0.56rem] bg-sidebar shadow-[inset_0_-1px_var(--color-border)] [scrollbar-color:var(--color-hover)_transparent] [scrollbar-width:thin] before:hidden sm:flex"
        ref={navigation}
        aria-label={t("sections")}
      >
        {entries.map(({ value: key, label }) => {
          const Icon = icons[key];
          return (
            <TabsTrigger
              className="m-0 inline-flex min-h-12 flex-[1_0_auto] items-center justify-center gap-1.5 whitespace-nowrap border-0 border-b-2 border-solid border-transparent px-[clamp(0.65rem,1.15cqi,1.25rem)] py-2 text-sm font-medium text-muted-foreground hover:bg-selected focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-focus data-[state=active]:border-b-current data-[state=active]:text-primary"
              key={key}
              value={key}
              data-section={key}
              title={label}
              onMouseEnter={() => schedulePrefetch(key)}
              onMouseLeave={cancelPrefetch}
              onFocus={() => prefetch(key)}
            >
              {
                <Icon
                  className="shrink-0 @max-[72rem]:hidden"
                  size={17}
                  aria-hidden="true"
                />
              }
              {label}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </>
  );
}

function AdminDashboard() {
  const search = useSearchParams();
  const searchTab = parseAdminTab(search.get("tab"));
  const [tab, setTab] = useState<AdminSectionKey | null>(searchTab);
  useEffect(() => {
    setTab(searchTab);
  }, [searchTab]);
  useEffect(() => {
    const syncFromHistory = () => {
      const next = new URLSearchParams(window.location.search).get("tab");
      setTab(parseAdminTab(next));
    };
    window.addEventListener("popstate", syncFromHistory);
    return () => window.removeEventListener("popstate", syncFromHistory);
  }, []);
  const [revision, setRevision] = useState(0);
  const health = useWorkspaceQuery(
    "/api/admin/health",
    adminHealthSchema,
    revision,
  );
  const summary = useChartQuery(
    !tab || tab === "users" ? "/api/admin/overview" : null,
    adminOverviewSchema,
    revision,
  );
  function changeTab(next: AdminSectionKey | null) {
    if (next === tab) return;
    const params = new URLSearchParams(window.location.search);
    for (const key of ["jobId", "nodeId", "q", "level", "kind"])
      params.delete(key);
    if (!next) params.delete("tab");
    else params.set("tab", next);
    const query = params.toString();
    // 立刻切换本地页签状态并浅同步 URL，避免等待 Next.js 路由往返。
    setTab(next);
    window.history.pushState(null, "", query ? `/admin?${query}` : "/admin");
  }

  const refreshHealth = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 tabular-nums [--admin-dirty:var(--color-muted-foreground)] [--admin-pending:var(--color-foreground)] [&>[data-admin-health]]:justify-between [&_[data-admin-section]]:rounded-panel [&_[data-admin-section]]:border [&_[data-admin-section]]:border-solid [&_[data-admin-section]]:border-border [&_[data-admin-section]]:bg-panel [&_[data-admin-section]]:p-[var(--panel-padding)]">
      <AdminHealthBar response={health} refresh={refreshHealth} />
      <Tabs
        onValueChange={(value) => changeTab(parseAdminTab(value))}
        className="@container flex min-w-0 flex-1 flex-col [&_[tabindex]]:scroll-mt-[calc(var(--app-shell-header-offset)+4.5rem)] [&_a]:scroll-mt-[calc(var(--app-shell-header-offset)+4.5rem)] [&_button]:scroll-mt-[calc(var(--app-shell-header-offset)+4.5rem)] [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-normal [&_h3]:text-base [&_h3]:font-semibold [&_h3]:leading-normal [&_input]:scroll-mt-[calc(var(--app-shell-header-offset)+4.5rem)] [&_select]:scroll-mt-[calc(var(--app-shell-header-offset)+4.5rem)] [&_summary]:scroll-mt-[calc(var(--app-shell-header-offset)+4.5rem)] [&_textarea]:scroll-mt-[calc(var(--app-shell-header-offset)+4.5rem)]"
        value={tab ?? "users"}
      >
        <AdminNavigation tab={tab} revision={revision} changeTab={changeTab} />
        <TabsContent
          className="flex min-h-0 flex-1 flex-col pt-4"
          value="users"
        >
          <AdminUsers summary={summary} onChange={refreshHealth} />
        </TabsContent>
        {/* 跟踪同步任务时保留筛选和结果，隐藏后暂停节点轮询。 */}
        <TabsContent
          forceMount={tab === "storage" || undefined}
          className="flex flex-1 flex-col pt-4 data-[state=inactive]:hidden"
          value="storage"
        >
          <AdminStorage onChange={refreshHealth} />
        </TabsContent>
        <TabsContent className="flex min-h-0 flex-1 flex-col pt-4" value="logs">
          <AdminLogCenter revision={revision} onChange={refreshHealth} />
        </TabsContent>
        <TabsContent className="pt-4" value="settings">
          <AdminSettingsPanels
            alerts={(initial) => (
              <AdminAlerts initial={initial} onSaved={refreshHealth} />
            )}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
