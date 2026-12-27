"use client";

import { IconWriting } from "@tabler/icons-react";
import {
  type Platform,
  type PublishTargetEdit,
  platformSchema,
  type SocialAccount,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { SectionCard } from "@/components/shadcn/sections";
import { ToggleField } from "@/components/shadcn/workspace-fields";
import {
  copyFromTarget,
  missingPlatformFields,
  type RowForm,
  targetEdit,
  timingFromTarget,
} from "./publish-editor-model";
import { CopyFields } from "./publish-fields";
import { PublishLabel } from "./publish-label";
import { ParameterFields } from "./publish-parameter-fields";
import { TimingFields } from "./timing-fields";

export function TargetEditor({
  disabled = false,
  footer,
  activity,

  form,
  accounts,
  ai,
  onChange,
}: {
  disabled?: boolean;
  footer?: ReactNode;
  activity?: ReactNode;

  form: RowForm;
  accounts: SocialAccount[];
  ai?: boolean;
  onChange: (form: RowForm) => void;
}) {
  const t = useTranslations("Publish");
  const common = useTranslations("Business");
  const platforms = platformSchema.options.filter((platform) =>
    accounts.some(
      (account) =>
        account.platform === platform && form.accountIds.includes(account.id),
    ),
  );
  const hiddenOverrides = platformSchema.options.filter(
    (platform) =>
      !platforms.includes(platform) && Boolean(form.overrides[platform]?.copy),
  );

  function renderPlatformPanel(platform: Platform) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <ParameterFields
          compact
          accountIds={accounts
            .filter(
              (a) =>
                a.platform === platform &&
                form.accountIds.includes(a.id) &&
                !form.variants[a.id],
            )
            .map((a) => a.id)}
          platforms={[platform]}
          value={form.params}
          onChange={(params) =>
            onChange({
              ...form,
              params,
              edited: { ...form.edited, declarations: true },
            })
          }
        />
      </div>
    );
  }

  const sharedFields = (
    <CopyFields
      value={form.copy}
      ai={{ enabled: ai }}
      onChange={(update) => {
        const copy = typeof update === "function" ? update(form.copy) : update;
        onChange({
          ...form,
          copy,
          edited: {
            ...form.edited,
            tags: form.edited.tags || copy.tags !== form.copy.tags,
          },
        });
      }}
    />
  );
  const accountVariants = accounts.filter(
    ({ id }) => form.accountIds.includes(id) && form.variants[id],
  );
  function renderVariants(list: SocialAccount[]) {
    return list.map((account) => (
      <div
        key={account.id}
        className="min-w-0 space-y-3 border-t border-solid border-border pt-2.5 [overflow-wrap:anywhere] [&_[data-editor-field]]:max-w-full [&_[data-editor-field]]:min-w-0 [&_label]:text-xs [&_legend]:text-xs"
      >
        <div
          className="flex h-6 min-w-0 items-center text-sm font-semibold"
          data-variant={form.accountIds.indexOf(account.id)}
        >
          <span className="truncate">
            {t("accountOverride", { account: account.displayName })} ·{" "}
            {common(`platforms.${account.platform}`)} · @{account.username}
          </span>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <ToggleField
            onCheckedChange={() => {
              const variants = { ...form.variants };
              delete variants[account.id];
              onChange({ ...form, variants });
            }}
            label={t("keepAccountOverride")}
            checked
          />
          <ExactTargetFields
            accountId={account.id}
            platform={account.platform}
            ai={ai}
            value={targetEdit(form, account.platform, account.id)}
            onChange={(edit) =>
              onChange({
                ...form,
                variants: { ...form.variants, [account.id]: edit },
              })
            }
          />
        </div>
      </div>
    ));
  }
  const orderedPlatforms = [
    platformSchema.enum.tiktok,
    platformSchema.enum.youtube,
  ] as const;
  return (
    <div className="flex min-w-0 flex-col gap-4 min-[75em]:grid min-[75em]:h-full min-[75em]:min-h-full min-[75em]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] min-[75em]:grid-rows-2">
      <div className="h-full min-h-0 min-w-0">
        <SectionCard className="scrollbar-none flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-4">
          <fieldset
            className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
            disabled={disabled}
          >
            <div className="flex h-6 min-w-0 items-center justify-between gap-2">
              <h2 className="m-0 truncate text-sm font-semibold">
                <span data-copy tabIndex={-1}>
                  <PublishLabel icon={IconWriting}>
                    {t("detailsStep")}
                  </PublishLabel>
                </span>
              </h2>
            </div>
            {sharedFields}
            {hiddenOverrides.map((platform) => (
              <div
                className="text-xs text-muted-foreground"
                key={platform}
                role="status"
              >
                {t("platformHintHidden", {
                  platform: common(`platforms.${platform}`),
                })}
              </div>
            ))}
          </fieldset>
          {footer}
        </SectionCard>
      </div>
      {activity && <div className="h-full min-h-0 min-w-0">{activity}</div>}
      {orderedPlatforms.map((platform) => {
        const target = accounts.find(
          (a) =>
            a.platform === platform &&
            form.accountIds.includes(a.id) &&
            !form.variants[a.id],
        );
        const selected = platforms.includes(platform);
        const missing =
          selected && target
            ? missingPlatformFields(form, platform, target.id).length
            : 0;
        const variants = accountVariants.filter((a) => a.platform === platform);
        return (
          <fieldset
            key={platform}
            className="m-0 h-full min-h-0 min-w-0 border-0 p-0"
            disabled={disabled}
          >
            <SectionCard className="scrollbar-none flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-4">
              <PlatformSettings
                platform={platform}
                selected={selected}
                missing={missing}
              >
                {renderPlatformPanel(platform)}
              </PlatformSettings>
              {renderVariants(variants)}
            </SectionCard>
          </fieldset>
        );
      })}
    </div>
  );
}

function ExactTargetFields({
  accountId,
  platform,
  value,
  onChange,
  ai,
}: {
  accountId: string;
  platform: Platform;
  value: PublishTargetEdit;
  onChange: (value: PublishTargetEdit) => void;
  ai?: boolean;
}) {
  const [form, setForm] = useState<RowForm>(() => {
    const copy = copyFromTarget(value);
    const timing = timingFromTarget(value);
    return {
      accountIds: [],
      copy,
      timing,
      params: value.platformParams,
      overrides: { [platform]: { copy, timing } },
      variants: {},
      edited: {},
    };
  });
  const { copy = form.copy, timing = form.timing } =
    form.overrides[platform] ?? {};
  function change(next: typeof form) {
    setForm(next);
    onChange(targetEdit(next, platform, ""));
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <CopyFields
        mode={platform}
        ai={{ enabled: ai }}
        value={copy}
        onChange={(update) =>
          change({
            ...form,
            overrides: {
              [platform]: {
                copy: typeof update === "function" ? update(copy) : update,
                timing,
              },
            },
          })
        }
      />
      <ParameterFields
        accountIds={[accountId]}
        platforms={[platform]}
        value={form.params}
        onChange={(params) => change({ ...form, params })}
      />
      <TimingFields
        value={timing}
        onChange={(next) =>
          change({ ...form, overrides: { [platform]: { copy, timing: next } } })
        }
      />
    </div>
  );
}

function PlatformSettings({
  platform,
  selected,
  missing,
  children,
}: {
  platform: Platform;
  selected: boolean;
  missing: number;
  children: ReactNode;
}) {
  const t = useTranslations("Publish");
  const common = useTranslations("Business");
  return (
    <div
      className="min-w-0 space-y-3 [overflow-wrap:anywhere] [&+&]:border-t [&+&]:border-solid [&+&]:border-border [&+&]:pt-2.5 [&_[data-editor-field]]:max-w-full [&_[data-editor-field]]:min-w-0 [&_label]:text-xs [&_legend]:text-xs"
      data-settings={platform}
    >
      <div className="flex h-6 min-w-0 items-center justify-between gap-2 text-sm font-semibold">
        <span className="truncate">
          {t("platformParameters", {
            platform: common(`platforms.${platform}`),
          })}
        </span>
        {selected && (
          <Badge className="shrink-0 whitespace-nowrap py-0.5">
            {missing
              ? t("missingParams", { count: missing })
              : t("paramsFilled")}
          </Badge>
        )}
      </div>
      {children}
    </div>
  );
}
