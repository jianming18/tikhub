"use client";

import { oauthPermissions, type Platform } from "@tikhub/shared";
import { useTranslations } from "next-intl";

export function PermissionSummary({ platform }: { platform: Platform }) {
  const t = useTranslations("Home");
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="m-0 text-sm">{t(`permissions.${platform}`)}</p>
      <div className="space-y-2">
        <div className="text-sm font-medium">{t("permissions.details")}</div>
        <div className="flex min-w-0 flex-col gap-2">
          {Object.entries(oauthPermissions[platform]).map(([key, scope]) => (
            <div key={scope}>
              <p className="m-0 text-sm">{t(`permissions.${key}`)}</p>
              <p className="m-0 text-muted-foreground text-xs wrap-anywhere">
                {scope}
              </p>
            </div>
          ))}
        </div>
      </div>
      <a
        href="/privacy#revoke"
        target="_blank"
        rel="noopener noreferrer"
        className="text-focus underline underline-offset-2 text-sm"
      >
        {t("permissions.revoke")}
      </a>
    </div>
  );
}
