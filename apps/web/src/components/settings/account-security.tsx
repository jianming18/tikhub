"use client";

import {
  accountDeleteSchema,
  ERROR_CODES,
  type Profile,
  passwordChangeSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type FormEvent, useRef, useState } from "react";
import { z } from "zod";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { InputField, PasswordField } from "@/components/shadcn/editor-fields";
import { FormActions } from "@/components/shadcn/form-actions";
import { SectionCard } from "@/components/shadcn/sections";
import { Skeleton } from "@/components/shadcn/skeleton";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { reportClientError } from "@/lib/client-errors";
import { useDevSession } from "@/lib/dev-session";
import { formatBytes, formatR2Bytes } from "@/lib/overview-format";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { QuotaProgress } from "../workspace/quota-progress";
import { DiscardSettings } from "./settings-feedback";
export function QuotaSummary({ profile }: { profile?: Profile }) {
  const { profileError } = useDevSession();
  const quotaTier = profile?.quotaTier;
  const usage = profile?.usage;
  const buckets = profile?.storageSummary;
  const t = useTranslations("Settings");
  const overview = useTranslations("Overview");
  const locale = useLocale();
  const tierLimit = (value?: number) => (profile ? (value ?? null) : undefined);
  const measures = [
    {
      key: "accountQuota",
      used: usage?.connectedAccounts,
      limit: tierLimit(quotaTier?.maxAccounts),
    },
    {
      key: "publishQuota",
      used: usage?.dailyPublishes,
      limit: tierLimit(quotaTier?.maxDailyPublishes),
    },
    {
      key: buckets ? "allBucketsStorageQuota" : "storageQuota",
      used: buckets ? buckets.usedBytes : usage?.storageBytes,
      limit: buckets
        ? buckets.totalCapacityBytes
        : tierLimit(quotaTier?.maxStorageBytes),
      size: true,
      allBuckets: Boolean(buckets),
    },
    {
      key: "fileQuota",
      used: usage?.largestFileBytes,
      limit: tierLimit(quotaTier?.maxFileSizeBytes),
      size: true,
    },
  ] as const;
  const personal = useTranslations("PersonalSettings");
  const number = new Intl.NumberFormat(locale);
  return (
    <SectionCard
      title={t("quota")}
      toggle={
        quotaTier && (
          <Badge className="shrink-0 whitespace-nowrap">
            {quotaTier.name}
            {quotaTier.isDefault && ` · ${t("defaultTier")}`}
          </Badge>
        )
      }
    >
      {!profile && <BusinessError error={profileError} />}
      <div className="grid min-w-0 grid-cols-4 gap-4">
        {measures.map(({ key, used, limit, ...options }) => {
          const format =
            "size" in options
              ? "allBuckets" in options && options.allBuckets
                ? (value: number) => formatR2Bytes(value, locale)
                : (value: number) => formatBytes(value, locale)
              : number.format;
          const value =
            used !== undefined && limit !== undefined
              ? `${format(used)} / ${limit === null ? overview("unlimited") : format(limit)}`
              : undefined;
          return (
            <div className="flex min-w-0 flex-col gap-[4px]" key={key}>
              <div className="m-0 text-sm text-muted-foreground">{t(key)}</div>
              {value && used !== undefined && limit !== undefined ? (
                <>
                  <div
                    className="m-0 text-sm font-semibold"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {value}
                  </div>
                  {limit !== null && (
                    <QuotaProgress
                      used={used}
                      limit={limit}
                      label={t(key)}
                      value={value}
                    />
                  )}
                  {key !== "fileQuota" && limit !== null && (
                    <div className="m-0 text-xs text-muted-foreground">
                      {personal(limit >= used ? "remaining" : "overLimit", {
                        value: format(Math.abs(limit - used)),
                      })}
                    </div>
                  )}
                  {key === "publishQuota" && (
                    <div className="m-0 text-xs text-muted-foreground">
                      {personal("resetUTC")}
                    </div>
                  )}
                </>
              ) : profileError ? (
                <div className="m-0 text-sm">— / —</div>
              ) : (
                <>
                  <Skeleton style={{ height: 20, width: "65%" }} />
                  <Skeleton style={{ height: 8 }} />
                </>
              )}
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}

export function PasswordForm() {
  const focusInvalidField = useInvalidFieldFocus();
  const t = useTranslations("Settings");
  const action = useWorkspaceAction();
  const [fields, setFields] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [invalidFields, setInvalidFields] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  function edit(field?: string) {
    setSaved(false);
    action.clear();
    setInvalidFields((current) =>
      field ? current.filter((key) => key !== field) : [],
    );
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    action.clear();
    const input = passwordChangeSchema.safeParse(fields);
    if (!input.success) {
      setInvalidFields(input.error.issues.map(({ path }) => String(path[0])));
      focusInvalidField(event.currentTarget);
      return;
    }
    setInvalidFields([]);
    void action.run(async () => {
      await workspaceRequest(
        "/api/settings/password",
        z.null(),
        jsonMutation("POST", input.data),
      );
      setFields({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setSaved(true);
    });
  }

  return (
    <SectionCard title={t("password")}>
      <form onSubmit={save} noValidate>
        <div className="flex min-w-0 flex-col gap-4">
          <div
            style={{ maxWidth: 360 }}
            className="flex min-w-0 flex-col gap-3"
          >
            {(
              ["currentPassword", "newPassword", "confirmPassword"] as const
            ).map((field) => (
              <PasswordField
                key={field}
                disabled={action.pending}
                label={t(field)}
                description={
                  field === "newPassword" && !invalidFields.includes(field)
                    ? t("newPasswordError")
                    : undefined
                }
                required
                value={fields[field]}
                toggleLabel={t("togglePassword")}
                autoComplete={
                  field === "currentPassword"
                    ? "current-password"
                    : "new-password"
                }
                error={invalidFields.includes(field) && t(`${field}Error`)}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  edit(field);
                  setFields((previous) => ({ ...previous, [field]: value }));
                }}
              />
            ))}
          </div>
          <BusinessError error={action.error} />
          {saved && <BusinessNotice>{t("passwordSaved")}</BusinessNotice>}
          <FormActions>
            <Button
              variant="outline"
              aria-busy={action.pending}
              disabled={!!action.pending}
              type="submit"
            >
              {t("password")}
            </Button>
            {Object.values(fields).some(Boolean) && (
              <DiscardSettings
                pending={action.pending}
                onDiscard={() => {
                  edit();
                  setFields({
                    currentPassword: "",
                    newPassword: "",
                    confirmPassword: "",
                  });
                }}
              />
            )}
          </FormActions>
        </div>
      </form>
    </SectionCard>
  );
}

export function DeleteAccount({ profile }: { profile: Pick<Profile, "user"> }) {
  const t = useTranslations("Settings");
  const common = useTranslations("Business");
  const router = useRouter();
  const action = useWorkspaceAction();
  const [opened, setOpened] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [email, setEmail] = useState("");
  const admin = profile.user.role === userRoleSchema.enum.admin;
  const matches =
    email.trim().toLowerCase() === profile.user.email.toLowerCase();

  function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = accountDeleteSchema.safeParse({ email });
    if (!input.success || !matches || admin) {
      if (!admin) reportClientError("VALIDATION", "settings");
      return;
    }
    void action.run(async () => {
      await workspaceRequest(
        "/api/settings/account",
        z.null(),
        jsonMutation("DELETE", input.data),
      );
      router.replace("/login");
      router.refresh();
    });
  }

  return (
    <SectionCard title={t("danger")}>
      <div className="flex min-w-0 flex-col items-start gap-4">
        {admin ? (
          <div
            className="m-0 text-sm text-muted-foreground"
            id="admin-delete-reason"
          >
            {common(`errors.${ERROR_CODES.CANNOT_MODIFY_ADMIN}`)}
          </div>
        ) : (
          <div className="m-0 text-sm text-muted-foreground">
            {t("deleteDescription")}
          </div>
        )}
        <Button
          variant="outline"
          disabled={admin}
          aria-describedby={admin ? "admin-delete-reason" : undefined}
          onClick={() => {
            setEmail("");
            action.clear();
            setOpened(true);
          }}
        >
          {t("delete")}
        </Button>
      </div>
      <OverlayPanel
        closeLabel={common("close")}
        showCloseButton={!action.pending}
        open={opened}
        initialFocusRef={cancelRef}
        onClose={() => {
          if (!action.pending) setOpened(false);
        }}
        title={t("deleteTitle")}
      >
        <form onSubmit={remove} noValidate>
          <div className="flex min-w-0 flex-col gap-4">
            <div className="m-0 text-sm">
              {t("deleteConfirm", { email: profile.user.email })}
            </div>
            <InputField
              label={t("confirmEmail")}
              type="email"
              autoComplete="off"
              value={email}
              required
              onChange={(event) => setEmail(event.currentTarget.value)}
            />
            <BusinessError error={action.error} />
            <div className="flex min-w-0 items-center flex-wrap justify-end gap-4">
              <Button
                ref={cancelRef}
                variant="outline"
                disabled={action.pending}
                onClick={() => setOpened(false)}
              >
                {common("back")}
              </Button>
              <Button
                aria-busy={action.pending}
                disabled={!matches || !!action.pending}
                type="submit"
              >
                {t("delete")}
              </Button>
            </div>
          </div>
        </form>
      </OverlayPanel>
    </SectionCard>
  );
}
