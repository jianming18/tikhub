"use client";

import {
  aiFieldSchema,
  captionLimit,
  copyTextLimits,
  type Platform,
  type PublishCopy,
  platformSchema,
  tiktokText,
  youtubeDescriptionBytes,
  youtubeTagLength,
} from "@tikhub/shared";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import type { Dispatch, SetStateAction } from "react";
import {
  AreaField,
  InputField,
  parseTagList,
  TagField,
} from "@/components/shadcn/editor-fields";
import { Skeleton } from "@/components/shadcn/skeleton";
import { useFieldAi } from "./field-ai-actions";

const platform = platformSchema.enum;

function AiCopyInput({
  bytes = false,
  field,
  label,
  platformNote,
  value,
  onChange,
  assistant,
  error,
  required,
}: {
  bytes?: boolean;
  field: keyof Omit<PublishCopy, "tags">;
  label: string;
  platformNote?: string;
  value: string;
  onChange: (value: string) => void;
  assistant: ReturnType<typeof useFieldAi>;
  error?: string | false;
  required?: boolean;
}) {
  const t = useTranslations("Publish");

  const multiline = field === aiFieldSchema.enum.description;
  const used = bytes
    ? new TextEncoder().encode(value.trim()).length
    : value.trim().length;
  const limit = bytes ? youtubeDescriptionBytes : copyTextLimits[field];
  const props = {
    label: (
      <span className="flex min-w-0 items-center flex-wrap gap-2">
        {label}
        {platformNote && (
          <span className="text-xs font-normal text-muted-foreground">
            {platformNote}
          </span>
        )}
        <span className="m-0 text-xs">
          {t(bytes ? "descriptionBytes" : "remaining", { used, limit })}
        </span>
      </span>
    ),
    required,
    value,
    error,
    inputClassName: multiline ? "pb-10 pr-3" : "pr-[4.25rem]",
    endSlot: assistant.buttons,
    endClassName: multiline ? "inset-y-auto bottom-1.5 right-1.5" : "right-1.5",
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
    ) => {
      assistant.edited();
      onChange(event.currentTarget.value);
    },
  };
  return (
    <div className="flex min-w-0 flex-col gap-[4px]">
      {multiline ? (
        <AreaField {...props} rows={4} />
      ) : (
        <InputField {...props} />
      )}
      {assistant.error}
      {assistant.undo && (
        <div className="flex min-w-0 items-center flex-wrap gap-4">
          {assistant.undo}
        </div>
      )}
      {assistant.comparison}
    </div>
  );
}

export function CopyFields({
  value,
  onChange,
  errors = [],
  ai,
  mode = "common",
}: {
  value: PublishCopy;
  onChange: Dispatch<SetStateAction<PublishCopy>>;
  errors?: string[];
  ai?: { enabled: boolean | undefined };
  mode?: Platform | "common";
}) {
  const t = useTranslations("Publish");
  const common = useTranslations("Business");
  const isCommon = mode === "common";
  const isTiktok = mode === platform.tiktok;
  const youtubeLabel = common("platforms.youtube");
  const bothPlatformsLabel = `${youtubeLabel}/${common("platforms.tiktok")}`;
  const used = isTiktok
    ? tiktokText(value.description, value.tags).length
    : youtubeTagLength(value.tags);
  const setTitle = (title: string) =>
    onChange((previous) => ({ ...previous, title }));
  const setDescription = (description: string) =>
    onChange((previous) => ({ ...previous, description }));
  const setTags = (tags: string[]) =>
    onChange((previous) => ({ ...previous, tags }));
  const titleAi = useFieldAi(
    aiFieldSchema.enum.title,
    value.title,
    ai?.enabled,
    setTitle,
  );
  const descriptionAi = useFieldAi(
    aiFieldSchema.enum.description,
    value.description,
    ai?.enabled,
    setDescription,
  );
  const tagsAi = useFieldAi(
    aiFieldSchema.enum.tags,
    value.tags.join(", "),
    ai?.enabled,
    (text) => {
      const next = parseTagList(text);
      if (next.length > 0) setTags(next);
    },
  );
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {!isTiktok && (
        <AiCopyInput
          field={aiFieldSchema.enum.title}
          label={t("titleField")}
          platformNote={isCommon ? youtubeLabel : undefined}
          value={value.title}
          error={errors.includes("title") && t("titleError")}
          required={mode === platform.youtube}
          assistant={titleAi}
          onChange={setTitle}
        />
      )}
      <AiCopyInput
        field={aiFieldSchema.enum.description}
        bytes={mode === platform.youtube}
        label={t(isTiktok ? "caption" : "description")}
        platformNote={isCommon ? bothPlatformsLabel : undefined}
        value={value.description}
        error={
          errors.includes("description") &&
          t(
            mode === platform.youtube
              ? "youtubeDescriptionError"
              : "descriptionError",
          )
        }
        assistant={descriptionAi}
        onChange={setDescription}
      />
      <div className="flex min-w-0 flex-col gap-[4px]">
        <TagField
          label={
            isCommon ? (
              <span className="flex min-w-0 items-center flex-wrap gap-2">
                {t("tags")}
                <span className="text-xs font-normal text-muted-foreground">
                  {bothPlatformsLabel}
                </span>
              </span>
            ) : (
              t("tags")
            )
          }
          description={
            mode !== "common" && (
              <span
                className={
                  used > (isTiktok ? captionLimit : 500)
                    ? "font-semibold"
                    : "text-muted-foreground"
                }
              >
                {isTiktok
                  ? t("captionCount", { used, limit: captionLimit })
                  : t("tagCount", { used })}
              </span>
            )
          }
          placeholder={t("tagsHint")}
          options={[]}
          value={value.tags}
          error={errors.includes("tags") && t("tagsError")}
          inputClassName="pr-[4.25rem]"
          endSlot={tagsAi.buttons}
          endClassName="right-1.5"
          onChange={(tags) => {
            tagsAi.edited();
            setTags(tags);
          }}
        />
        {tagsAi.error}
        {tagsAi.undo && (
          <div className="flex min-w-0 items-center flex-wrap gap-4">
            {tagsAi.undo}
          </div>
        )}
        {tagsAi.comparison}
      </div>
    </div>
  );
}

export type ScheduleValue = { date: string | null; time: string };

export function scheduledIso({ date, time }: ScheduleValue) {
  const timestamp = date && time ? Date.parse(`${date}T${time}Z`) : Number.NaN;
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

export const ScheduleField = dynamic(
  () => import("./schedule-field").then((m) => m.ScheduleField),
  { loading: () => <Skeleton style={{ height: 60 }} /> },
);
