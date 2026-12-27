import {
  type CreatorInfo,
  creatorInfoSchema,
  tiktokVisibilitySchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/shadcn/skeleton";
import { BusinessError } from "@/components/workspace/workspace-ui";
import {
  requestError,
  type WorkspaceError,
  workspaceRequest,
} from "@/lib/workspace-api";

export function resolveCreatorOptions(
  hasAccounts: boolean,
  current?: { items?: CreatorInfo[]; error?: WorkspaceError },
) {
  const items = hasAccounts ? (current?.items ?? []) : [];
  const loading = hasAccounts && !current;
  const failed = hasAccounts && !!current?.error;
  const loaded = hasAccounts && !!current?.items;
  const visibility = hasAccounts
    ? tiktokVisibilitySchema.options.filter(
        (v) =>
          items.length > 0 &&
          items.every((info) => info.visibility.includes(v)),
      )
    : [...tiktokVisibilitySchema.options];
  return {
    items,
    loading,
    failed,
    loaded,
    visibility,
    disabled: {
      disableComments:
        hasAccounts &&
        (!items.length || items.some((info) => info.commentDisabled)),
      disableDuet:
        hasAccounts &&
        (!items.length || items.some((info) => info.duetDisabled)),
      disableStitch:
        hasAccounts &&
        (!items.length || items.some((info) => info.stitchDisabled)),
    },
  };
}

export function useCreators(ids: string[]) {
  const t = useTranslations("Publish");
  const key = JSON.stringify(ids);
  const [result, set] = useState<{
    key: string;
    items?: CreatorInfo[];
    error?: WorkspaceError;
  }>();
  useEffect(() => {
    const [, ...accounts] = JSON.parse(key) as [number, ...string[]];
    if (!accounts.length) return;
    const controller = new AbortController();
    Promise.all(
      accounts.map((id) =>
        workspaceRequest(
          `/api/accounts/${encodeURIComponent(id)}/creator-info`,
          creatorInfoSchema,
          { signal: controller.signal },
        ),
      ),
    ).then(
      (items) => {
        if (!controller.signal.aborted) set({ key, items });
      },
      (error) => {
        if (!controller.signal.aborted)
          set({ key, error: requestError(error) });
      },
    );
    return () => controller.abort();
  }, [key]);
  const current = result?.key === key ? result : undefined;
  const { items, loading, failed, loaded, visibility, disabled } =
    resolveCreatorOptions(ids.length > 0, current);
  return {
    loading,
    failed,
    loaded,
    visibility,
    disabled,
    notice: !ids.length ? null : failed && current?.error ? (
      <BusinessError error={current.error} />
    ) : loading ? (
      <div
        className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
        role="status"
      >
        <Skeleton className="h-[18px] w-16 shrink-0" aria-hidden="true" />
        <span>{t("creatorLoading")}</span>
      </div>
    ) : (
      <>
        {items.map((info, i) =>
          info.commentDisabled || info.duetDisabled || info.stitchDisabled ? (
            <div className="m-0 text-xs" key={ids[i]}>
              {t("creatorDisabled", {
                items: [
                  info.commentDisabled && t("interactionComments"),
                  info.duetDisabled && t("interactionDuet"),
                  info.stitchDisabled && t("interactionStitch"),
                ]
                  .filter(Boolean)
                  .join(" · "),
              })}
            </div>
          ) : null,
        )}
        {!visibility.length && (
          <div className="m-0 text-xs" role="alert">
            {t(ids.length > 1 ? "noCommonPrivacy" : "noPrivacy")}
          </div>
        )}
      </>
    ),
  };
}

export function TikTokPolicies({ branded }: { branded: boolean }) {
  const t = useTranslations("Publish");
  return (
    <div className="m-0 text-xs text-muted-foreground">
      {t("policyPrefix")}{" "}
      <a
        className="cursor-pointer text-foreground underline"
        href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
        target="_blank"
        rel="noopener noreferrer"
      >
        {t("musicTerms")}
      </a>
      {branded && (
        <>
          {" · "}
          <a
            className="cursor-pointer text-foreground underline"
            href="https://www.tiktok.com/legal/page/global/bc-policy/en"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("brandTerms")}
          </a>
        </>
      )}
    </div>
  );
}
