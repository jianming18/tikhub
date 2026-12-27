"use client";
import { IconRefresh } from "@tabler/icons-react";
import type { adminHealthSchema } from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import {
  OverlayPanel,
  ToolbarSlot,
} from "@/components/shadcn/workspace-elements";
import type { useWorkspaceQuery } from "@/lib/workspace-api";
import {
  DESKTOP_TOOLBAR_QUERY,
  useMediaQueryState,
} from "@/lib/workspace-hooks";
import { AdminListState } from "./admin-ui";
import { dispatchDelayed, serviceState } from "./service-state";

export function AdminHealthBar({
  response,
  refresh,
}: {
  response: ReturnType<typeof useWorkspaceQuery<typeof adminHealthSchema>>;
  refresh: () => void;
}) {
  const t = useTranslations("Admin.Health");
  const common = useTranslations("Business");
  const locale = useLocale();
  const [opened, setOpened] = useState(false);
  const [checked, setChecked] = useState<Date>();
  useEffect(() => {
    if (response.data) setChecked(new Date());
  }, [response.data]);
  const data = response.loading || response.error ? undefined : response.data;
  const state = serviceState(data);
  const desktop = useMediaQueryState(DESKTOP_TOOLBAR_QUERY);
  const services = data
    ? Object.entries({
        web: data.web.online,
        postgres: data.postgres.online,
        worker: data.postgres.online ? data.worker.online : null,
        redisCore: data.redis.core.online,
        redisCache: data.redis.cache.online,
        caddy: data.caddy.online,
      })
    : [];
  const tools = (
    <div
      data-admin-health=""
      className="flex min-w-0 flex-wrap items-center gap-2 [&_span]:rounded-2xl [&_span]:text-xs [&_span]:font-[550] [&_span]:normal-case"
    >
      <Button
        size="sm"
        variant="ghost"
        className="px-2"
        onClick={() => setOpened(true)}
        title={t("title")}
      >
        {t(response.loading ? "checking" : state)}
      </Button>
      <Button
        variant="outline"
        aria-busy={response.loading}
        disabled={!!response.loading}
        className="px-2"
        onClick={refresh}
        aria-label={t("refresh")}
        title={t("refresh")}
      >
        <IconRefresh size={16} />
      </Button>
    </div>
  );
  return (
    <>
      {desktop === true ? (
        <ToolbarSlot target="#admin-tools">{tools}</ToolbarSlot>
      ) : desktop === false ? (
        tools
      ) : null}
      <OverlayPanel
        sheet
        closeLabel={common("close")}
        open={opened}
        onClose={() => setOpened(false)}
        title={t("title")}
      >
        <div className="flex min-w-0 flex-col gap-4">
          {checked && (
            <div className="m-0 text-xs text-muted-foreground">
              {t("lastCheck", { time: checked.toLocaleTimeString(locale) })}
            </div>
          )}
          <AdminListState {...response} empty={false} />
          {data &&
            services.map(([name, online]) => (
              <div
                className="flex min-w-0 items-center flex-wrap justify-between gap-4"
                key={name}
              >
                <div className="m-0 text-sm">{t(name)}</div>
                <Badge>
                  {t(
                    online === null ? "unknown" : online ? "online" : "offline",
                  )}
                </Badge>
              </div>
            ))}
          {data && (
            <>
              <div className="flex min-w-0 items-center flex-wrap justify-between gap-4">
                <div className="m-0 text-sm">{t("dispatch")}</div>
                <div className="m-0 text-sm">
                  {data.dispatchDelaySeconds === null
                    ? t("unknown")
                    : t("seconds", { n: data.dispatchDelaySeconds })}
                </div>
              </div>
              {data.dispatchThresholdSeconds !== null &&
                dispatchDelayed(data) && (
                  <div className="m-0 text-sm">
                    {t("dispatchWarning", { n: data.dispatchThresholdSeconds })}
                  </div>
                )}
              {!data.redis.core.online && (
                <div className="m-0 text-sm">{t("coreWarning")}</div>
              )}
              {!data.redis.cache.online && (
                <div className="m-0 text-sm">{t("cacheWarning")}</div>
              )}
              {data.postgres.online && !data.worker.online && (
                <div className="m-0 text-sm">{t("workerWarning")}</div>
              )}
            </>
          )}
          <div className="m-0 text-sm text-muted-foreground">{t("scope")}</div>
          <Button
            variant="outline"
            aria-busy={response.loading}
            disabled={!!response.loading}
            onClick={refresh}
          >
            {t("refresh")}
          </Button>
        </div>
      </OverlayPanel>
    </>
  );
}
