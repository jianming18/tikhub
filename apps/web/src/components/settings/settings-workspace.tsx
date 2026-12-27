"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/shadcn/button";
import { SectionCard } from "@/components/shadcn/sections";
import { Skeleton } from "@/components/shadcn/skeleton";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import { PasswordForm, QuotaSummary } from "./account-security";
import { PROFILE_COLUMNS_CLASS, ProfileForm } from "./profile-form";
import { type SettingsGroup, useSettingsGroup } from "./settings-feedback";

export function SettingsWorkspace() {
  const t = useTranslations("PersonalSettings");
  const settings = useTranslations("Settings");
  const { profile, profileError } = useDevSession();
  const focusInvalidField = useInvalidFieldFocus();
  const info = useSettingsGroup();

  function profileFields(labels: string[]) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <div className="grid grid-cols-2 items-start gap-x-[0.95rem] gap-y-[0.65rem] @max-[33rem]:grid-cols-1 [&>div]:min-w-0">
          {labels.map((label) => (
            <div className="flex min-w-0 flex-col gap-[4px]" key={label}>
              <span>{label}</span>
              {profileError ? "—" : <Skeleton style={{ height: 36 }} />}
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="@container grid min-h-[calc(100dvh-9.5rem)] min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4 text-sm [&_*]:focus-visible:outline-2 [&_*]:focus-visible:outline-offset-2 [&_*]:focus-visible:outline-focus [&>*]:min-w-0">
      {profileError && <BusinessError error={profileError} />}
      <SectionCard title={t("basic")}>
        {profile ? (
          <ProfileForm
            initial={profile}
            locked={false}
            group={info}
            focusInvalidField={focusInvalidField}
          />
        ) : (
          <div className={PROFILE_COLUMNS_CLASS}>
            {profileFields([t("email"), t("role")])}
            {profileFields([settings("name")])}
          </div>
        )}
      </SectionCard>
      <QuotaSummary profile={profile} />
      <PasswordForm />
      <SaveBar groups={[info]} locked={info.pending} />
    </div>
  );
}
function SaveBar({
  groups,
  locked,
}: {
  groups: SettingsGroup[];
  locked: boolean;
}) {
  const t = useTranslations("PersonalSettings");
  const settings = useTranslations("Settings");

  const changed = groups.filter((g) => g.dirty);
  const pending = groups.some((g) => g.pending);
  if (!changed.length) return null;
  const disabled = pending || locked;
  function save() {
    if (disabled) return;
    for (const group of changed) group.ref.current?.requestSubmit();
  }
  return (
    <div className="sticky bottom-0 z-[5] mt-auto flex flex-wrap items-center justify-end gap-[0.55rem] border-t border-solid border-border bg-sidebar px-[0.4rem] py-3 max-[28em]:static @max-[29rem]:grid @max-[29rem]:grid-cols-2 @max-[29rem]:gap-1.5 @max-[29rem]:px-0 @max-[29rem]:py-2 @max-[29rem]:[&_button]:px-1 [&_span[role=status]]:me-auto [&_span[role=status]]:text-xs [&_span[role=status]]:text-muted-foreground @max-[29rem]:[&_span[role=status]]:col-span-full">
      <span role="status">{settings("unsavedChanges")}</span>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled}
        onClick={() => {
          for (const group of changed) group.ref.current?.reset();
        }}
      >
        {t("cancel")}
      </Button>
      <Button
        size="sm"
        aria-busy={pending}
        disabled={disabled || !!pending}
        onClick={save}
      >
        {t("changes")}
      </Button>
    </div>
  );
}
