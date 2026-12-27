"use client";

import {
  type AdminSettings,
  type Platform,
  platformMetricsSchema,
  platformSchema,
  platformSettingsInputSchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/shadcn/button";
import { InputField, PasswordField } from "@/components/shadcn/editor-fields";
import { saveSettings } from "@/features/admin/settings/api";
import { cn } from "@/lib/cn";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatMetric } from "@/lib/overview-format";
import {
  jsonMutation,
  useWorkspaceAction,
  useWorkspaceQuery,
  workspaceRequest,
} from "@/lib/workspace-api";
import { SecretConfirm } from "./admin-settings-fields";
import { AdminFeedback, formatAdminDate, useAdminForm } from "./admin-ui";
import { PlatformConfigHeading } from "./platform-config";

const platforms = platformSchema.options;
const { youtube } = platformSchema.enum;
function PlatformCredentialCard({
  platform,
  config,
  callback,
  expectedUpdatedAt,
  accountsCount,
  requestsCount,
  subscriptions,
  checkPending,
  checked,
  checkError,
  onVerify,
  onSaved,
}: {
  platform: Platform;
  config: AdminSettings["platforms"][Platform];
  callback: string;
  expectedUpdatedAt?: string | null;
  accountsCount: number | null;
  requestsCount: number | null;
  subscriptions?: ReactNode;
  checkPending: boolean;
  checked: boolean;
  checkError?: ReturnType<typeof useWorkspaceAction>["error"];
  onVerify: () => void;
  onSaved: (next: AdminSettings) => void;
}) {
  const t = useTranslations("AdminInsights.siteOverview");
  const settingsT = useTranslations("Admin.Settings");
  const common = useTranslations("Business");
  const admin = useTranslations("Admin");
  const locale = useLocale();
  const form = useAdminForm();
  const [clientId, setClientId] = useState(config.clientId);
  const [clientSecret, setClientSecret] = useState("");
  const [confirmSecret, setConfirmSecret] = useState(false);
  const dirty = clientId !== config.clientId || Boolean(clientSecret.trim());

  const commit = () =>
    form.submit(
      platformSettingsInputSchema,
      {
        clientId,
        clientSecret: clientSecret.trim() ? clientSecret : undefined,
      },
      async (input) => {
        const response = await saveSettings(`platform_${platform}`, {
          ...input,
          expectedUpdatedAt,
        });
        onSaved(response);
        setClientId(response.platforms[platform].clientId);
        setClientSecret("");
        setConfirmSecret(false);
        return admin("updated");
      },
    );

  return (
    <article id={`platform-${platform}`} tabIndex={-1}>
      <PlatformConfigHeading
        platform={platform}
        config={config}
        extra={
          <span
            className="text-xs font-medium text-muted-foreground tabular-nums"
            title={`${t("requests")}: ${formatMetric(requestsCount, locale)}`}
          >
            {formatMetric(requestsCount, locale, true)}
          </span>
        }
      />
      <div className="flex items-center justify-between gap-4 border-b border-solid border-border py-1">
        {t("accounts")}
        <b title={formatMetric(accountsCount, locale)}>
          {formatMetric(accountsCount, locale, true)}
        </b>
      </div>
      <form
        className="flex min-w-0 flex-1 flex-col gap-2.5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (config.hasSecret && clientSecret.trim()) {
            setConfirmSecret(true);
            return;
          }
          commit();
        }}
      >
        <div className="grid grid-cols-1 items-end gap-3 @min-[28rem]:grid-cols-2">
          <InputField
            label={t("client")}
            readOnly={form.pending}
            value={clientId}
            placeholder={t("blank")}
            onChange={(event) => {
              form.reset();
              setClientId(event.currentTarget.value);
            }}
          />
          <PasswordField
            label={t("secret")}
            readOnly={form.pending}
            value={clientSecret}
            placeholder={admin(
              config.hasSecret ? "secretSet" : "secretMissing",
            )}
            autoComplete="new-password"
            toggleLabel={admin("toggleSecret")}
            onChange={(event) => {
              form.reset();
              setClientSecret(event.currentTarget.value);
            }}
          />
        </div>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">
            {t("callback")}
          </div>
          <CallbackAddress platform={platform} address={callback} />
        </div>
        {!confirmSecret && <AdminFeedback {...form} />}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              aria-busy={form.pending}
              disabled={!dirty || !!form.pending}
              type="submit"
            >
              {common("save")}
            </Button>
            {dirty && (
              <Button
                variant="outline"
                type="button"
                disabled={form.pending}
                onClick={() => {
                  form.reset();
                  setClientId(config.clientId);
                  setClientSecret("");
                }}
              >
                {settingsT("discardEdits")}
              </Button>
            )}
          </div>
          <Button
            variant="outline"
            type="button"
            aria-busy={checkPending && checked}
            disabled={checkPending || !!(checkPending && checked)}
            onClick={onVerify}
          >
            {t("check")}
          </Button>
        </div>
        {subscriptions && (
          <div className="space-y-1 border-t border-solid border-border pt-2">
            {subscriptions}
          </div>
        )}
      </form>
      {checked && !checkPending && (
        <AdminFeedback
          error={checkError}
          notice={t("checked", {
            platform: common(`platforms.${platform}`),
          })}
        />
      )}
      <SecretConfirm
        open={confirmSecret}
        service={common(`platforms.${platform}`)}
        form={form}
        onClose={() => setConfirmSecret(false)}
        onConfirm={commit}
      />
    </article>
  );
}

export function SiteOverview({
  data,
  onSaved,
}: {
  data: AdminSettings;
  onSaved: (platform: Platform, next: AdminSettings) => void;
}) {
  const t = useTranslations("AdminInsights.siteOverview");
  const settings = useTranslations("AdminInsights.settingsForm");
  const locale = useLocale();
  const { zone } = useDisplayDates();
  const metrics = useWorkspaceQuery(
    "/api/admin/ops/metrics/platforms",
    platformMetricsSchema,
  );
  const check = useWorkspaceAction();
  const [checked, setChecked] = useState<Platform>();
  const info = metrics.loading || metrics.error ? undefined : metrics.data;
  const accounts = info?.authorized;
  const subscriptions = info?.youtubeWebhook;
  function verify(platform: Platform) {
    void check.run(async () => {
      setChecked(platform);
      await workspaceRequest(
        "/api/admin/settings/platform/check",
        z.null(),
        jsonMutation("POST", { platform }),
      );
    });
  }
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-4 tabular-nums",
        "[&_small]:block [&_small]:text-xs [&_small]:leading-normal [&_small]:text-muted-foreground",
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 [&>details]:@container [&>div]:@container">
        <div
          data-editor-panel=""
          className="min-w-0 rounded-panel border border-solid border-border bg-panel p-[var(--panel-padding)] text-xs [overflow-wrap:anywhere]"
        >
          <h3 className="m-0 text-lg">{t("credentials")}</h3>
          <div className="mt-3 grid grid-cols-2 gap-4 @max-[27rem]:grid-cols-1 [&>article+article]:border-s [&>article+article]:border-solid [&>article+article]:border-border [&>article+article]:ps-4 @max-[27rem]:[&>article+article]:border-s-0 @max-[27rem]:[&>article+article]:border-t @max-[27rem]:[&>article+article]:ps-0 @max-[27rem]:[&>article+article]:pt-3 [&>article]:flex [&>article]:flex-col [&>article]:gap-2.5 [&>article]:text-sm [&>article_b]:text-[0.86rem]">
            {platforms.map((platform) => (
              <PlatformCredentialCard
                key={platform}
                platform={platform}
                config={data.platforms[platform]}
                callback={data.oauthCallbacks[platform]}
                expectedUpdatedAt={data.versions?.[`platform_${platform}`]}
                accountsCount={accounts?.[platform] ?? null}
                requestsCount={info?.traffic[platform].requests ?? null}
                subscriptions={
                  platform === youtube &&
                  subscriptions &&
                  subscriptions.mode !== "off" ? (
                    <>
                      <div className="space-y-1">
                        <div className="text-xs font-medium text-muted-foreground">
                          {settings("waitingPush", {
                            missing: subscriptions.unsubscribed,
                            expired: subscriptions.expired,
                          })}
                        </div>
                        <small>
                          {t("pushCounts", {
                            unsubscribed: subscriptions.unsubscribed,
                            pending: subscriptions.pending,
                            waiting: subscriptions.waiting,
                            receiving: subscriptions.receiving,
                            expired: subscriptions.expired,
                          })}
                        </small>
                      </div>
                      <small>
                        {subscriptions.lastReceivedAt
                          ? t("lastPush", {
                              date: formatAdminDate(
                                subscriptions.lastReceivedAt,
                                locale,
                                zone,
                              ),
                            })
                          : t("missing")}
                      </small>
                    </>
                  ) : null
                }
                checkPending={check.pending}
                checked={checked === platform}
                checkError={check.error}
                onVerify={() => verify(platform)}
                onSaved={(next) => onSaved(platform, next)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function CallbackAddress({
  platform,
  address,
}: {
  platform: Platform;
  address: string;
}) {
  const t = useTranslations("Admin.Settings");
  const common = useTranslations("Business");
  const copy = useWorkspaceAction();
  const [copied, setCopied] = useState("");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="m-0 min-w-0 flex-1 text-xs [overflow-wrap:anywhere]">
          {address}
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          aria-busy={copy.pending}
          disabled={!!copy.pending}
          type="button"
          aria-label={t("copyCallback", {
            platform: common(`platforms.${platform}`),
          })}
          onClick={() =>
            void copy.run(async () => {
              setCopied("");
              await navigator.clipboard.writeText(address);
              setCopied(address);
            })
          }
        >
          {copied === address ? t("copied") : t("copy")}
        </Button>
      </div>
      <AdminFeedback error={copy.error} />
    </div>
  );
}
