"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  type Profile,
  type ProfileUpdate,
  profileSchema,
  profileUpdateSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { InputField } from "@/components/shadcn/editor-fields";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { type SettingsGroup, useGroupStatus } from "./settings-feedback";

export const PROFILE_COLUMNS_CLASS =
  "grid grid-cols-[minmax(10rem,14rem)_minmax(0,50rem)] items-start gap-6 @max-[48rem]:grid-cols-[minmax(0,1fr)] @max-[48rem]:gap-3";

export function ProfileForm({
  initial: profile,
  locked,
  group,
  focusInvalidField,
}: {
  initial: Profile;
  locked: boolean;
  group: SettingsGroup;
  focusInvalidField: (form: HTMLFormElement) => void;
}) {
  const [saved, setSaved] = useState(false);
  const t = useTranslations("Settings");
  const labels = useTranslations("PersonalSettings");
  const shell = useTranslations("Shell");
  const { acceptProfile } = useDevSession();
  const action = useWorkspaceAction();

  const form = useForm<ProfileUpdate>({
    resolver: zodResolver(profileUpdateSchema),
    defaultValues: {
      name: profile.user.name,
    },
  });

  const dirty = form.formState.isDirty;

  function clearFeedback() {
    setSaved(false);
    action.clear();
  }

  function discard() {
    clearFeedback();
    form.reset({
      name: profile.user.name,
    });
  }

  const onSubmit = form.handleSubmit(
    (values) => {
      if (!dirty || action.pending || locked) return;
      clearFeedback();
      const payload = profileUpdateSchema.parse({
        name: values.name,
      });
      void action.run(async () => {
        const updated = await workspaceRequest(
          "/api/settings/profile",
          profileSchema,
          jsonMutation("PATCH", payload),
        );
        form.reset({
          name: updated.user.name,
        });
        acceptProfile(updated);
        setSaved(true);
      });
    },
    () => {
      if (group.ref.current) focusInvalidField(group.ref.current);
    },
  );

  useGroupStatus(group, dirty, action.pending);
  return (
    <form
      noValidate
      ref={group.ref}
      onSubmit={(event) => {
        void onSubmit(event);
      }}
      onReset={(event) => {
        event.preventDefault();
        discard();
      }}
    >
      <div className={PROFILE_COLUMNS_CLASS}>
        <div
          style={{ minWidth: 0 }}
          className="flex min-w-0 flex-col gap-[2px]"
        >
          <div className="m-0 text-sm font-semibold">{labels("email")}</div>
          <div className="m-0 text-sm" style={{ overflowWrap: "anywhere" }}>
            {profile.user.email}
          </div>
          <div className="m-0 text-sm text-muted-foreground">
            {labels("role")} · {shell(`roles.${profile.user.role}`)}
          </div>
        </div>
        <div style={{ minWidth: 0 }} className="flex min-w-0 flex-col gap-3">
          <InputField
            style={{ maxWidth: 360 }}
            label={t("name")}
            autoComplete="name"
            disabled={action.pending}
            required
            {...form.register("name", {
              onChange: () => clearFeedback(),
            })}
            error={Boolean(form.formState.errors.name) && t("nameError")}
          />
        </div>
      </div>
      <BusinessError error={action.error} />
      {saved && <BusinessNotice>{t("profileSaved")}</BusinessNotice>}
    </form>
  );
}
