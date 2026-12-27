"use client";

import {
  adminSettingsSchema,
  announcementLevelSchema,
  type SiteAvailability,
  type SiteAvailabilityInput,
  siteAvailabilityInputSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { DateTimePickerField } from "@/components/shadcn/date-time-picker";
import { AreaField, SelectField } from "@/components/shadcn/editor-fields";
import { FeatureSwitch, FormActions } from "@/components/shadcn/form-actions";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import { refreshSiteStatus } from "@/lib/site-status-refresh";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { AdminFeedback } from "./admin-ui";
import { SettingsSection } from "./settings-section";

function TimeField({
  error,
  label,
  value,
  disabled,
  onChange,
}: {
  error?: string;
  label: string;
  value: string | null;
  disabled?: boolean;
  onChange: (value: string | null) => void;
}) {
  const t = useTranslations("SiteAvailability");
  return (
    <DateTimePickerField
      label={label}
      error={error}
      disabled={disabled}
      value={value}
      onChange={onChange}
      labels={{
        placeholder: t("pickDateTime"),
        timeLabel: t("timeLabel"),
        presetNow: t("presetNow"),
        presetPlus1h: t("presetPlus1h"),
        presetPlus24h: t("presetPlus24h"),
        clear: t("clearTime"),
      }}
    />
  );
}

function isAnnouncementDirty(
  draft: SiteAvailabilityInput["announcement"],
  saved: SiteAvailabilityInput["announcement"],
): boolean {
  return (
    draft.enabled !== saved.enabled ||
    draft.level !== saved.level ||
    draft.startsAt !== saved.startsAt ||
    draft.endsAt !== saved.endsAt ||
    draft.message.zh !== saved.message.zh
  );
}

export function AdminSiteAvailability({
  initial,
  leftColumn,
  rightBottom,
}: {
  initial: SiteAvailability;
  leftColumn?: React.ReactNode;
  rightBottom?: React.ReactNode;
}) {
  const [value, setValue] = useState(initial);
  const { version: _version, ...savedAnnouncement } = value.announcement;

  return (
    <>
      <div className="flex min-w-0 flex-col gap-4 @min-[54rem]:col-span-6">
        {leftColumn}
      </div>
      <div className="flex min-w-0 flex-col gap-4 @min-[54rem]:col-span-6">
        <AnnouncementCard
          saved={savedAnnouncement}
          updatedAt={value.updatedAt}
          onSaved={setValue}
        />
        {rightBottom}
      </div>
    </>
  );
}

function AnnouncementCard({
  saved,
  updatedAt,
  onSaved,
}: {
  saved: SiteAvailabilityInput["announcement"];
  updatedAt: string | null;
  onSaved: (next: SiteAvailability) => void;
}) {
  const t = useTranslations("SiteAvailability");
  const state = useTranslations("Business");
  const settings = useTranslations("Admin.Settings");
  const focusInvalid = useInvalidFieldFocus();
  const action = useWorkspaceAction();
  const [draft, setDraft] = useState(saved);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState(false);
  const dirty = isAnnouncementDirty(draft, saved);

  const parsed = siteAvailabilityInputSchema.safeParse({
    announcement: draft,
  });

  function fieldError(path: string) {
    if (!submitted || parsed.success) return;
    const issue = parsed.error.issues.find(
      (item) => item.path.join(".") === path,
    );
    if (!issue) return;
    if (path.includes(".message.")) return t("requiredMessage");
    return t(issue.code === "custom" ? "endAfterStart" : "invalidTime");
  }

  function update(fields: Partial<SiteAvailabilityInput["announcement"]>) {
    action.clear();
    setNotice(false);
    setDraft((old) => ({ ...old, ...fields }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    action.clear();
    setNotice(false);
    setSubmitted(true);
    if (!parsed.success) {
      focusInvalid(event.currentTarget);
      return;
    }
    void action.run(async () => {
      const updated = await workspaceRequest(
        "/api/admin/settings/site_availability",
        adminSettingsSchema,
        jsonMutation("PUT", { ...parsed.data, expectedUpdatedAt: updatedAt }),
      );
      onSaved(updated.site_availability);
      const { version: _v, ...nextAnnouncement } =
        updated.site_availability.announcement;
      setDraft(nextAnnouncement);
      setSubmitted(false);
      setNotice(true);
      refreshSiteStatus();
    });
  }

  return (
    <SettingsSection>
      <div className="flex min-w-0 flex-col gap-3 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2 border-b border-solid border-border pb-3">
          <div className="min-w-0">
            <h3 className="m-0 flex flex-wrap items-center gap-2 text-base font-semibold leading-normal">
              <span>{t("announcement")}</span>
              <Badge>
                {state("featureState", {
                  state: saved.enabled ? "active" : "off",
                })}
              </Badge>
            </h3>
            <p className="m-0 mt-1 text-xs text-muted-foreground">
              {t("timeHint")}
            </p>
          </div>
          <FeatureSwitch
            active={saved.enabled}
            aria-label={t("enableAnnouncement")}
            checked={draft.enabled}
            disabled={action.pending}
            onCheckedChange={(checked) => update({ enabled: checked })}
          />
        </div>
        <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
          <fieldset
            className="m-0 grid min-w-0 grid-cols-1 items-stretch gap-4 border-0 p-0 @min-[34rem]:grid-cols-[15rem_minmax(0,1fr)]"
            disabled={action.pending}
          >
            <div className="flex min-w-0 flex-col gap-3">
              <div className="min-w-0">
                <SelectField
                  label={t("level")}
                  value={draft.level}
                  options={announcementLevelSchema.options.map((level) => ({
                    value: level,
                    label: t(`levels.${level}`),
                  }))}
                  onChange={(level) => {
                    const valid = announcementLevelSchema.safeParse(level);
                    if (valid.success) update({ level: valid.data });
                  }}
                />
              </div>
              <div className="min-w-0">
                <TimeField
                  label={t("startsAt")}
                  disabled={action.pending}
                  error={fieldError("announcement.startsAt")}
                  value={draft.startsAt}
                  onChange={(startsAt) => update({ startsAt })}
                />
              </div>
              <div className="min-w-0">
                <TimeField
                  label={t("endsAt")}
                  disabled={action.pending}
                  error={fieldError("announcement.endsAt")}
                  value={draft.endsAt}
                  onChange={(endsAt) => update({ endsAt })}
                />
              </div>
            </div>
            <div className="min-w-0">
              <AreaField
                className="flex h-full flex-col [&>div.relative]:flex-1"
                inputClassName="h-full min-h-[10.5rem] resize-none"
                endClassName="right-2"
                label={t("announcementMessage.zh")}
                aria-label={t("announcementMessage.zh")}
                error={fieldError("announcement.message.zh")}
                maxLength={1000}
                value={draft.message.zh}
                required={draft.enabled}
                onChange={(event) =>
                  update({
                    message: {
                      ...draft.message,
                      zh: event.currentTarget.value,
                    },
                  })
                }
              />
            </div>
          </fieldset>
          <AdminFeedback
            error={action.error}
            notice={notice ? t("saved") : undefined}
          />
          <FormActions>
            {dirty && (
              <>
                <div className="m-0 text-xs" role="status">
                  {settings("dirty")}
                </div>
                <Button
                  variant="outline"
                  type="button"
                  disabled={action.pending}
                  onClick={(event) => {
                    event.currentTarget.form?.querySelector("input")?.focus();
                    setSubmitted(false);
                    action.clear();
                    setDraft(saved);
                  }}
                >
                  {settings("discardEdits")}
                </Button>
              </>
            )}
            <Button
              aria-busy={action.pending}
              disabled={!dirty || !!action.pending}
              type="submit"
            >
              {state("save")}
            </Button>
          </FormActions>
        </form>
      </div>
    </SettingsSection>
  );
}
