"use client";

import {
  IconArrowForwardUp,
  IconBookmarkFilled,
  IconHeartFilled,
  IconHomeFilled,
  IconMessage2Filled,
  IconMessageCircleFilled,
  IconMusic,
  IconPlus,
  IconSearch,
  IconSquareRoundedPlusFilled,
  IconThumbUpFilled,
  IconUserFilled,
  IconX,
} from "@tabler/icons-react";
import { platformSchema, type SocialAccount } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  AvatarFallback,
  AvatarImage,
  AvatarRoot,
} from "@/components/shadcn/avatar";
import { SelectField } from "@/components/shadcn/editor-fields";
import { cn } from "@/lib/cn";
import { previewContent, type RowForm } from "./publish-editor-model";
import { VideoPreview } from "./video-preview";

export function TargetPreview({
  selected,
  setSelected,
  accounts,
  form,
  file,
  mediaId,
  poster,
  mediaPicker,
  onClear,
  clearDisabled,
}: {
  selected: string | null;
  setSelected: (id: string | null) => void;
  accounts: SocialAccount[];
  form: RowForm;
  file: File | null;
  mediaId?: string;
  poster?: string;
  mediaPicker?: ReactNode;
  onClear?: () => void;
  clearDisabled?: boolean;
}) {
  const t = useTranslations("Publish");
  const common = useTranslations("Business");

  const targets = accounts.filter((a) => form.accountIds.includes(a.id));
  const active = targets.find((a) => a.id === selected) ?? targets[0];
  const platform = active?.platform ?? platformSchema.enum.tiktok;
  const isTikTok = platform === platformSchema.enum.tiktok;
  const options = targets.filter((a) => a.platform === platform);
  const { copy } = previewContent(form, active);
  const tags = copy.tags
    .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
    .join(" ");
  const empty = !file && !mediaId;
  const avatarLabel = active
    ? (active.profile.alias ?? active.displayName).slice(0, 1).toUpperCase()
    : "";

  const video = (
    <VideoPreview
      file={file}
      mediaId={mediaId}
      poster={poster}
      hideEmpty={!!mediaPicker}
      action={
        !empty && onClear ? (
          <button
            type="button"
            aria-label={t("clearVideo")}
            title={t("clearVideo")}
            disabled={clearDisabled}
            onClick={onClear}
            className="absolute top-3 left-3 z-20 inline-flex size-10 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-neutral-900 text-white shadow-md transition-colors hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
          >
            <IconX className="size-5" stroke={2.2} aria-hidden="true" />
          </button>
        ) : undefined
      }
      overlay={
        <div
          className="pointer-events-none absolute inset-0 text-white [background:linear-gradient(to_bottom,rgba(0,0,0,0.48),transparent_20%,transparent_58%,rgba(0,0,0,0.68)_86%,rgba(0,0,0,0.9))]"
          aria-hidden="true"
        >
          <div className="absolute top-[2.6cqw] left-1/2 h-[6.8cqw] w-[29cqw] -translate-x-1/2 rounded-full bg-black ring-1 ring-white/10" />

          <div className="flex min-w-0 items-center justify-between px-[4.2cqw] pt-[13.5cqw] text-[4cqw] drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)]">
            <span className="size-[5.2cqw]" />
            <div className="flex items-center gap-[4.5cqw]">
              <span className="font-medium text-white/75">
                {isTikTok ? t("following") : t("shorts")}
              </span>
              <span className="relative font-semibold text-white after:absolute after:inset-x-[15%] after:-bottom-[1cqw] after:h-[0.65cqw] after:rounded-full after:bg-white after:content-['']">
                {isTikTok ? t("forYou") : common(`platforms.${platform}`)}
              </span>
            </div>
            <IconSearch className="size-[5.2cqw]" stroke={2.2} />
          </div>

          <div
            className={cn(
              "absolute right-[2.6cqw] flex w-[12.5cqw] flex-col items-center gap-[3.8cqw] drop-shadow-[0_1px_4px_rgba(0,0,0,0.75)]",
              empty ? "bottom-[21cqw]" : "bottom-[26cqw]",
            )}
          >
            {isTikTok && (
              <div className="relative mb-[1.4cqw] flex items-center justify-center">
                <AvatarRoot className="size-[11cqw] rounded-full border-[0.5cqw] border-white bg-neutral-800">
                  <AvatarImage
                    src={active?.avatarUrl ?? undefined}
                    alt=""
                    className="object-cover"
                  />
                  <AvatarFallback className="rounded-full bg-neutral-800 text-[3.4cqw] font-semibold text-white">
                    {avatarLabel || <IconUserFilled className="size-[5cqw]" />}
                  </AvatarFallback>
                </AvatarRoot>
                <span className="absolute -bottom-[2cqw] grid size-[4.6cqw] place-items-center rounded-full bg-[#fe2c55] text-white shadow-sm">
                  <IconPlus className="size-[2.8cqw]" stroke={3} />
                </span>
              </div>
            )}

            {isTikTok ? (
              <IconHeartFilled className="size-[8.2cqw]" />
            ) : (
              <IconThumbUpFilled className="size-[7.6cqw]" />
            )}
            <IconMessageCircleFilled className="size-[7.8cqw]" />
            {isTikTok && <IconBookmarkFilled className="size-[7.6cqw]" />}
            <IconArrowForwardUp className="size-[8cqw]" stroke={2.4} />

            {isTikTok && (
              <div className="mt-[0.6cqw] grid size-[9.8cqw] place-items-center rounded-full border-[1.5cqw] border-neutral-800/95 bg-neutral-950 shadow-sm">
                <IconMusic className="size-[3.5cqw] text-white/90" />
              </div>
            )}
          </div>

          <div
            className={cn(
              "absolute right-[17.5cqw] left-[3.2cqw] space-y-[1.1cqw] drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]",
              empty ? "bottom-[20.5cqw]" : "bottom-[25.5cqw]",
            )}
          >
            <div className="flex min-w-0 items-center gap-[1.8cqw]">
              {!isTikTok && (
                <AvatarRoot className="size-[6.4cqw] shrink-0 rounded-full border-[0.35cqw] border-white/80 bg-neutral-800">
                  <AvatarImage
                    src={active?.avatarUrl ?? undefined}
                    alt=""
                    className="object-cover"
                  />
                  <AvatarFallback className="rounded-full bg-neutral-800 text-[2.4cqw] font-semibold text-white">
                    {avatarLabel || (
                      <IconUserFilled className="size-[3.4cqw]" />
                    )}
                  </AvatarFallback>
                </AvatarRoot>
              )}
              <div
                className={cn(
                  "m-0 truncate text-[3.8cqw] font-semibold",
                  active ? "text-white" : "text-white/55",
                )}
              >
                @{active ? active.username : t("account")}
              </div>
            </div>
            <div className="m-0 line-clamp-2 text-[3.3cqw] leading-snug">
              {copy.title || copy.description || tags ? (
                <>
                  {copy.title && (
                    <span className="font-medium text-white">
                      {copy.title}
                      {copy.description || tags ? " " : ""}
                    </span>
                  )}
                  {(copy.description || tags) && (
                    <span className="text-white/90">
                      {[copy.description, tags].filter(Boolean).join(" ")}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-white/55">
                  {t("titleField")} {t("description")}
                </span>
              )}
            </div>
          </div>

          <div className="absolute inset-x-0 bottom-0 flex h-[17cqw] flex-col bg-black px-[1cqw] pt-[1.4cqw] pb-[2cqw]">
            <div className="grid flex-1 grid-cols-5 place-items-center text-white/75">
              <IconHomeFilled className="size-[5.8cqw] text-white" />
              <IconSearch className="size-[5.8cqw]" stroke={2.1} />
              {isTikTok ? (
                <span className="relative inline-flex h-[7cqw] w-[10.8cqw] items-center justify-center">
                  <span className="absolute inset-y-0 left-0 w-[8cqw] rounded-[2cqw] bg-[#25f4ee]" />
                  <span className="absolute inset-y-0 right-0 w-[8cqw] rounded-[2cqw] bg-[#fe2c55]" />
                  <span className="relative grid h-full w-[8.4cqw] place-items-center rounded-[2cqw] bg-white text-black">
                    <IconPlus className="size-[4.3cqw]" stroke={2.8} />
                  </span>
                </span>
              ) : (
                <IconSquareRoundedPlusFilled className="size-[7cqw] text-white" />
              )}
              <IconMessage2Filled className="size-[5.8cqw]" />
              <IconUserFilled className="size-[5.8cqw]" />
            </div>
            <div className="mx-auto mt-[1.4cqw] h-[1.2cqw] w-[33.5cqw] rounded-full bg-white/90" />
          </div>
        </div>
      }
    />
  );
  return (
    <div className="flex w-full min-w-0 flex-col items-center [overflow-wrap:anywhere] [--portrait-max-width:calc(84dvh*0.4793)]">
      <div className="flex w-full min-w-0 flex-col items-center gap-3">
        {options.length > 1 && (
          <SelectField
            aria-label={t("targets")}
            value={active?.id}
            onChange={setSelected}
            options={options.map((a) => ({
              value: a.id,
              label: `${a.displayName} (@${a.username})`,
            }))}
          />
        )}
        <div className="relative flex w-full min-w-0 flex-col items-center">
          <div className="flex w-full justify-center">{video}</div>
          {mediaPicker && (
            <div
              className={
                empty
                  ? "absolute inset-0 z-10 flex justify-center [&>fieldset]:h-full [&>fieldset]:w-full [&>fieldset]:max-w-[min(100%,var(--portrait-max-width,20.375rem))]"
                  : "pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-5 pb-12 [&>fieldset]:w-full [&>fieldset]:max-w-[min(100%,var(--portrait-max-width,20.375rem))]"
              }
            >
              {mediaPicker}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
