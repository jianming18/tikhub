"use client";

import { IconAlertTriangle, IconInfoCircle, IconX } from "@tabler/icons-react";
import {
  announcementLevelSchema,
  type SiteStatus,
  siteStatusSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { listenForSiteStatusRefresh } from "@/lib/site-status-refresh";
import { useWorkspaceQuery } from "@/lib/workspace-api";

const key = "tikhub-announcement-dismissed";
const { info } = announcementLevelSchema.enum;

export function SiteNotices({ children }: { children?: ReactNode }) {
  const t = useTranslations("SiteAvailability");
  const status = useWorkspaceQuery("/api/site/status", siteStatusSchema);
  const { reload } = status;
  const [lastData, setLastData] = useState<SiteStatus>();
  const [dismissed, setDismissed] = useState<string | null>();
  const activeData = status.data ?? lastData;
  const announcement = activeData?.announcement;

  useEffect(() => {
    if (status.data) setLastData(status.data);
  }, [status.data]);

  useEffect(() => {
    try {
      setDismissed(window.sessionStorage.getItem(key));
    } catch {
      setDismissed(null);
    }
  }, []);

  useEffect(() => {
    const refresh = listenForSiteStatusRefresh(reload);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      refresh();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reload]);

  function dismiss(version: number) {
    const value = String(version);
    setDismissed(value);
    try {
      window.sessionStorage.setItem(key, value);
    } catch {
      // Storage can be disabled by browser settings.
    }
  }

  const showAnnouncement =
    announcement &&
    dismissed !== undefined &&
    dismissed !== String(announcement.version);

  return (
    <>
      {showAnnouncement && (
        <div className="mb-4 flex min-w-0 flex-col gap-2">
          <div
            role="alert"
            className="flex items-start gap-2 rounded-control bg-muted px-3 py-2 text-sm text-foreground [&>svg]:shrink-0"
          >
            {announcement.level === info ? (
              <IconInfoCircle size={18} aria-hidden="true" />
            ) : (
              <IconAlertTriangle size={18} aria-hidden="true" />
            )}
            <p className="m-0 text-sm wrap-anywhere whitespace-pre-wrap">
              <strong>{t(`levels.${announcement.level}`)}</strong>{" "}
              {announcement.message.zh}
            </p>
            <Button
              className="ml-auto shrink-0"
              variant="ghost"
              size="icon"
              aria-label={t("dismiss")}
              onClick={() => dismiss(announcement.version)}
            >
              <IconX size={16} />
            </Button>
          </div>
        </div>
      )}
      {children}
    </>
  );
}
