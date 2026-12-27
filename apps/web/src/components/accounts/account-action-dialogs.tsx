"use client";

import { IconLoader } from "@tabler/icons-react";
import {
  type Platform,
  platformSchema,
  type SocialAccount,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type ComponentProps, useRef } from "react";
import { PermissionSummary } from "@/components/public/permissions";
import { Button } from "@/components/shadcn/button";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { BusinessError } from "@/components/workspace/workspace-ui";

export function AccountActionDialogs({
  request,
  remove,
  mock,
  pending,
  error,
  onCloseRequest,
  onStartAuth,
  onCloseRemove,
  onConfirmRemove,
}: {
  request?: { platform: Platform; accountId?: string };
  remove?: SocialAccount;
  mock: boolean;
  pending: boolean;
  error?: ComponentProps<typeof BusinessError>["error"];
  onCloseRequest: () => void;
  onStartAuth: (request: { platform: Platform; accountId?: string }) => void;
  onCloseRemove: () => void;
  onConfirmRemove: (account: SocialAccount) => void;
}) {
  const t = useTranslations("Accounts");
  const common = useTranslations("Business");
  const permissions = useTranslations("Home.permissions");
  const requestCancelRef = useRef<HTMLButtonElement>(null);
  const removeCancelRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <OverlayPanel
        closeLabel={common("close")}
        open={!!request}
        initialFocusRef={requestCancelRef}
        onClose={onCloseRequest}
        title={
          request &&
          permissions("connect", {
            platform: common(`platforms.${request.platform}`),
          })
        }
      >
        {request && (
          <div className="flex min-w-0 flex-col gap-4">
            <PermissionSummary platform={request.platform} />
            <div className="justify-end flex min-w-0 flex-wrap items-center gap-4">
              <Button
                variant="outline"
                ref={requestCancelRef}
                onClick={onCloseRequest}
              >
                {common("back")}
              </Button>
              <Button disabled={pending} onClick={() => onStartAuth(request)}>
                {permissions("continue")}
              </Button>
            </div>
          </div>
        )}
      </OverlayPanel>
      <OverlayPanel
        closeLabel={common("close")}
        open={!!remove}
        initialFocusRef={removeCancelRef}
        onClose={() => {
          if (!pending) onCloseRemove();
        }}
        title={t("unlinkTitle")}
      >
        <div className="flex min-w-0 flex-col gap-4">
          {remove && (
            <p className="m-0 text-sm" style={{ overflowWrap: "anywhere" }}>
              {t("unlinkBody", {
                name: `${common(`platforms.${remove.platform}`)} · ${remove.displayName} (@${remove.username})`,
              })}
            </p>
          )}
          {remove?.owner && (
            <p
              className="m-0 text-xs text-muted-foreground"
              style={{ overflowWrap: "anywhere" }}
            >
              {t("ownerLabel", {
                name: remove.owner.name,
                email: remove.owner.email,
              })}
            </p>
          )}
          {remove?.platform === platformSchema.enum.youtube && !mock && (
            <p className="m-0 text-sm">{t("youtubeRevocation")}</p>
          )}
          <BusinessError error={error} />
          <div className="justify-end flex min-w-0 flex-wrap items-center gap-4">
            <Button
              variant="outline"
              ref={removeCancelRef}
              disabled={pending}
              onClick={onCloseRemove}
            >
              {common("back")}
            </Button>
            <Button
              disabled={pending}
              aria-busy={pending}
              onClick={() => {
                if (remove) onConfirmRemove(remove);
              }}
            >
              {pending && (
                <IconLoader
                  aria-hidden
                  size={14}
                  className="motion-safe:animate-spin"
                />
              )}
              {t("unlink")}
            </Button>
          </div>
        </div>
      </OverlayPanel>
    </>
  );
}
