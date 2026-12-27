"use client";

import {
  allowsPaidPartnership,
  type Platform,
  type PlatformParams,
  platformSchema,
  tiktokVisibilitySchema,
  videoLanguages,
  youtubeCategorySchema,
  youtubeVisibilitySchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";
import { SelectField } from "@/components/shadcn/editor-fields";
import { Switch } from "@/components/shadcn/switch";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/shadcn/tabs";
import { CheckField } from "@/components/shadcn/workspace-fields";
import { TikTokPolicies, useCreators } from "./creator-options";

const platform = platformSchema.enum;
export type PlatformFormParams = {
  [P in Platform]?: Partial<NonNullable<PlatformParams[P]>>;
};

export const defaultTiktok = {
  visibility: tiktokVisibilitySchema.enum.public,
  commercialContent: false,
  disableComments: false,
  disableDuet: false,
  disableStitch: false,
  isAigc: false,
  brandOrganic: false,
  brandContent: false,
} as const;
export const defaultYoutube = {
  visibility: youtubeVisibilitySchema.enum.public,
  madeForKids: false,
  containsSyntheticMedia: false,
  notifySubscribers: true,
  embeddable: true,
} as const;

function ParameterSwitch({
  id,
  label,
  checked,
  disabled = false,
  onCheckedChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3">
      <label
        htmlFor={id}
        className={`text-sm leading-none ${
          disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
        }`}
      >
        {label}
      </label>
      <Switch
        id={id}
        disabled={disabled}
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

export function ParameterFields({
  accountIds,
  compact = false,
  platforms,
  value,
  onChange,
}: {
  accountIds: string[];
  compact?: boolean;
  platforms: Platform[];
  value: PlatformFormParams;
  onChange: (value: PlatformFormParams) => void;
}) {
  const t = useTranslations("Publish");
  const common = useTranslations("Business");
  const switchId = useId();

  const tiktokAccountIds = platforms.includes(platform.tiktok)
    ? accountIds
    : [];
  const creator = useCreators(tiktokAccountIds);
  if (!platforms.length) return null;
  const tiktok = { ...defaultTiktok, ...value[platform.tiktok] };
  const restricted =
    !!tiktok.visibility && !allowsPaidPartnership(tiktok.visibility);
  const visibilityPlaceholder = creator.loading
    ? t("creatorLoading")
    : creator.loaded && !creator.visibility.length
      ? t(tiktokAccountIds.length > 1 ? "noCommonPrivacy" : "noPrivacy")
      : t("visibility");
  const youtube = {
    ...defaultYoutube,
    ...value[platform.youtube],
  };
  return (
    <Tabs key={platforms.join(",")} defaultValue={platforms[0]}>
      {compact ? null : platforms.length === 1 ? (
        <div className="m-0 text-sm font-semibold">
          {t("platformParameters", {
            platform: common(`platforms.${platforms[0]}`),
          })}
        </div>
      ) : (
        <TabsList aria-label={t("parameters")}>
          {platforms.map((target) => (
            <TabsTrigger key={target} value={target}>
              {t("platformParameters", {
                platform: common(`platforms.${target}`),
              })}
            </TabsTrigger>
          ))}
        </TabsList>
      )}
      {platforms.includes(platform.tiktok) && (
        <TabsContent className="pt-2" value={platform.tiktok}>
          <div className="flex min-w-0 flex-col gap-4">
            <SelectField
              label={compact ? undefined : t("visibility")}
              aria-label={t("visibility")}
              placeholder={visibilityPlaceholder}
              disabled={!creator.visibility.length}
              value={tiktok.visibility ?? null}
              error={
                creator.loaded &&
                tiktok.visibility &&
                !creator.visibility.includes(tiktok.visibility) &&
                t("noPrivacy")
              }
              options={[...creator.visibility]
                .sort(
                  (a, b) =>
                    Number(b === tiktokVisibilitySchema.enum.public) -
                    Number(a === tiktokVisibilitySchema.enum.public),
                )
                .map((value) => ({
                  disabled:
                    !!tiktok.brandContent && !allowsPaidPartnership(value),
                  value,
                  label: t(`visibilityOptions.${value}`),
                }))}
              onChange={(selected) => {
                const parsed = tiktokVisibilitySchema.safeParse(selected);
                if (parsed.success)
                  onChange({
                    ...value,
                    [platform.tiktok]: {
                      ...tiktok,
                      visibility: parsed.data,
                    },
                  });
              }}
            />
            <div className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-4">
              {(
                ["disableComments", "disableDuet", "disableStitch"] as const
              ).map((field) => {
                const locked = creator.disabled[field];
                const checked =
                  creator.loaded && locked ? true : Boolean(tiktok[field]);
                return (
                  <ParameterSwitch
                    key={field}
                    id={`${switchId}-${field}`}
                    label={t(field)}
                    disabled={locked}
                    checked={checked}
                    onCheckedChange={(next) =>
                      onChange({
                        ...value,
                        [platform.tiktok]: {
                          ...tiktok,
                          [field]: next,
                        },
                      })
                    }
                  />
                );
              })}
              <ParameterSwitch
                id={`${switchId}-isAigc`}
                label={t("isAigc")}
                checked={!!tiktok.isAigc}
                onCheckedChange={(checked) =>
                  onChange({
                    ...value,
                    [platform.tiktok]: {
                      ...tiktok,
                      isAigc: checked,
                    },
                  })
                }
              />
              <ParameterSwitch
                id={`${switchId}-commercialContent`}
                label={t("commercialContent")}
                checked={!!tiktok.commercialContent}
                onCheckedChange={(checked) =>
                  onChange({
                    ...value,
                    [platform.tiktok]: {
                      ...tiktok,
                      commercialContent: checked,
                      ...(checked
                        ? {}
                        : { brandOrganic: false, brandContent: false }),
                    },
                  })
                }
              />
            </div>
            {tiktok.commercialContent && (
              <div className="flex min-w-0 flex-col gap-3 pl-5">
                <div className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-4">
                  {(["brandOrganic", "brandContent"] as const).map((field) => (
                    <CheckField
                      key={field}
                      label={t(field)}
                      disabled={
                        field === "brandContent" &&
                        restricted &&
                        !tiktok.brandContent
                      }
                      description={
                        field === "brandContent" && restricted
                          ? t("brandVisibility")
                          : undefined
                      }
                      checked={tiktok[field] === true}
                      onCheckedChange={(checked) =>
                        onChange({
                          ...value,
                          [platform.tiktok]: {
                            ...tiktok,
                            [field]: checked,
                          },
                        })
                      }
                    />
                  ))}
                </div>
                {(tiktok.brandOrganic || tiktok.brandContent) && (
                  <TikTokPolicies branded={!!tiktok.brandContent} />
                )}
              </div>
            )}
            {creator.notice}
          </div>
        </TabsContent>
      )}
      {platforms.includes(platform.youtube) && (
        <TabsContent className="pt-2" value={platform.youtube}>
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid min-w-0 grid-cols-2 items-start gap-2.5">
              <SelectField
                label={t("visibility")}
                aria-label={t("visibility")}
                value={youtube.visibility}
                options={youtubeVisibilitySchema.options.map((value) => ({
                  value,
                  label: t(`visibilityOptions.${value}`),
                }))}
                onChange={(selected) => {
                  const parsed = youtubeVisibilitySchema.safeParse(selected);
                  if (parsed.success)
                    onChange({
                      ...value,
                      [platform.youtube]: {
                        ...youtube,
                        visibility: parsed.data,
                      },
                    });
                }}
              />
              <SelectField
                label={t("madeForKids")}
                aria-label={t("madeForKids")}
                value={youtube.madeForKids ? "yes" : "no"}
                options={[
                  { value: "no", label: common("no") },
                  { value: "yes", label: common("yes") },
                ]}
                onChange={(selected) =>
                  onChange({
                    ...value,
                    [platform.youtube]: {
                      ...youtube,
                      madeForKids: selected === "yes",
                    },
                  })
                }
              />
              <SelectField
                label={t("category")}
                aria-label={t("category")}
                clearable
                placeholder={t("leaveUnset")}
                value={youtube.categoryId ?? null}
                options={youtubeCategorySchema.options.map((option) => ({
                  value: option,
                  label: t(`categories.${option}`),
                }))}
                onChange={(selected) =>
                  onChange({
                    ...value,
                    [platform.youtube]: {
                      ...youtube,
                      categoryId:
                        youtubeCategorySchema.safeParse(selected).data,
                    },
                  })
                }
              />
              <SelectField
                label={t("hasPaidProductPlacement")}
                aria-label={t("hasPaidProductPlacement")}
                clearable
                placeholder={t("leaveUnset")}
                options={[
                  { value: "yes", label: common("yes") },
                  { value: "no", label: common("no") },
                ]}
                value={
                  youtube.hasPaidProductPlacement == null
                    ? null
                    : youtube.hasPaidProductPlacement
                      ? "yes"
                      : "no"
                }
                onChange={(choice) =>
                  onChange({
                    ...value,
                    [platform.youtube]: {
                      ...youtube,
                      hasPaidProductPlacement:
                        choice === null ? undefined : choice === "yes",
                    },
                  })
                }
              />
            </div>
            <YoutubeLanguageFields
              youtube={youtube}
              onChange={(patch) =>
                onChange({
                  ...value,
                  [platform.youtube]: { ...youtube, ...patch },
                })
              }
            />
            <div className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-4">
              <ParameterSwitch
                id={`${switchId}-containsSyntheticMedia`}
                label={t("syntheticMedia")}
                checked={!!youtube.containsSyntheticMedia}
                onCheckedChange={(checked) =>
                  onChange({
                    ...value,
                    [platform.youtube]: {
                      ...youtube,
                      containsSyntheticMedia: checked,
                    },
                  })
                }
              />
              {(["notifySubscribers", "embeddable"] as const).map((key) => (
                <ParameterSwitch
                  key={key}
                  id={`${switchId}-${key}`}
                  label={t(key)}
                  checked={Boolean(youtube[key])}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...value,
                      [platform.youtube]: { ...youtube, [key]: checked },
                    })
                  }
                />
              ))}
            </div>
          </div>
        </TabsContent>
      )}
    </Tabs>
  );
}

function YoutubeLanguageFields({
  youtube,
  onChange,
}: {
  youtube: Partial<NonNullable<PlatformParams["youtube"]>>;
  onChange: (patch: Partial<NonNullable<PlatformParams["youtube"]>>) => void;
}) {
  const t = useTranslations("Publish");
  const languages = new Intl.DisplayNames([useLocale()], { type: "language" });
  const options = videoLanguages.options.map((lang) => ({
    value: lang,
    label: languages.of(lang) ?? lang,
  }));
  return (
    <div className="grid min-w-0 grid-cols-2 items-start gap-2.5">
      {(["defaultLanguage", "defaultAudioLanguage"] as const).map((key) => (
        <SelectField
          key={key}
          label={t(key)}
          aria-label={t(key)}
          searchable
          clearable
          placeholder={t("leaveUnset")}
          options={options}
          value={youtube[key] ?? null}
          onChange={(choice) =>
            onChange({ [key]: videoLanguages.safeParse(choice).data })
          }
        />
      ))}
    </div>
  );
}
