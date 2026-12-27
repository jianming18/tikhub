"use client";

import { IconLoader } from "@tabler/icons-react";
import { type Platform, permissionReport } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";

export function AccountPermissions({
  platform,
  grantedScopes,
  busy,
  onAuthorize,
}: {
  platform: Platform;
  grantedScopes: string[] | null;
  busy: boolean;
  onAuthorize?: () => void;
}) {
  const t = useTranslations("Governance");
  const purposes = useTranslations("Home.permissions");
  const { permissions, missing, additional, known } = permissionReport(
    platform,
    grantedScopes,
  );
  const complete = known && !missing.length;
  return (
    <div className="gap-2 flex min-w-0 flex-col">
      <h3 className="m-0 font-semibold text-sm">{t("permissions")}</h3>
      <div
        className={
          complete || !known
            ? "text-sm text-muted-foreground"
            : "text-sm text-destructive"
        }
        role="status"
      >
        {!known
          ? t("permissionsNotReported")
          : complete
            ? t("allPermissions")
            : grantedScopes?.length
              ? t("permissionsMissing", { count: missing.length })
              : t("noPermissions")}
      </div>
      {permissions.map(({ key, scope, granted }) => (
        <div className="gap-2 items-start flex min-w-0 " key={scope}>
          <Badge style={{ flexShrink: 0 }}>
            {t(
              granted === null
                ? "unconfirmed"
                : granted
                  ? "granted"
                  : "notGranted",
            )}
          </Badge>
          <div style={{ minWidth: 0 }}>
            <p className="m-0 text-sm">{purposes(key)}</p>
            <p
              className="text-muted-foreground m-0 text-xs"
              style={{ overflowWrap: "anywhere" }}
            >
              {scope}
            </p>
          </div>
        </div>
      ))}
      {additional.length > 0 && (
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">
            {t("additionalPermissions")}
          </div>
          {additional.map((scope) => (
            <p
              className="m-0 text-xs"
              key={scope}
              style={{ overflowWrap: "anywhere" }}
            >
              {scope}
            </p>
          ))}
        </div>
      )}
      {!complete && onAuthorize && (
        <>
          <p className="text-muted-foreground m-0 text-sm">
            {t("permissionRetryHint")}
          </p>
          <Button
            disabled={busy}
            aria-busy={busy}
            variant="outline"
            onClick={onAuthorize}
          >
            {busy && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {t("reviewAuthorization")}
          </Button>
        </>
      )}
    </div>
  );
}
