"use client";

import {
  type AdminSettings,
  defaultSupportEmail,
  domainDeploymentSchema,
  legalVersions,
  publicContactSchema,
  siteSettingsSchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { DatePickerField } from "@/components/shadcn/date-time-picker";
import { InputField } from "@/components/shadcn/editor-fields";
import { FormActions } from "@/components/shadcn/form-actions";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import { saveSettings } from "@/features/admin/settings/api";
import { useDisplayDates } from "@/lib/display-preferences";
import type { SavedSettings } from "./admin-settings-fields";
import {
  AdminConfirm,
  AdminFeedback,
  formatAdminDate,
  useAdminForm,
} from "./admin-ui";
import { SettingsSection } from "./settings-section";

type Contact = AdminSettings["public_contact"];
const policies = ["terms", "privacy"] as const;
const dateFields = ["effectiveOn", "updatedOn"] as const;

function isSamePolicy(a?: Contact["terms"], b?: Contact["terms"]): boolean {
  return (
    (a?.version ?? "") === (b?.version ?? "") &&
    (a?.effectiveOn ?? "") === (b?.effectiveOn ?? "") &&
    (a?.updatedOn ?? "") === (b?.updatedOn ?? "")
  );
}

function isContactDirty(draft: Contact, saved: Contact): boolean {
  return (
    draft.supportEmail !== saved.supportEmail ||
    draft.operatorName !== saved.operatorName ||
    !isSamePolicy(draft.terms, saved.terms) ||
    !isSamePolicy(draft.privacy, saved.privacy)
  );
}

function DirtyFormControls({
  dirty,
  pending,
  onDiscard,
}: {
  dirty: boolean;
  pending?: boolean;
  onDiscard: () => void;
}) {
  const t = useTranslations("Admin.Settings");
  if (!dirty) return null;
  return (
    <>
      <div className="m-0 text-xs" role="status">
        {t("dirty")}
      </div>
      <Button
        variant="outline"
        type="button"
        disabled={pending}
        onClick={(event) => {
          event.currentTarget.form?.querySelector("input")?.focus();
          onDiscard();
        }}
      >
        {t("discardEdits")}
      </Button>
    </>
  );
}

export function PublicContactEditor({
  value,
  expectedUpdatedAt,
  saved,
}: {
  value: Contact;
  expectedUpdatedAt?: string | null;
  saved: SavedSettings;
}) {
  const t = useTranslations("Admin.Settings");
  const admin = useTranslations("Admin");
  const common = useTranslations("Business");
  const form = useAdminForm();
  const focusInvalid = useInvalidFieldFocus();
  const fields = useTranslations("AdminInsights.settingsForm");
  const [draft, setDraft] = useState(value);
  const [errors, setErrors] = useState<string[]>([]);
  const dirty = isContactDirty(draft, value);

  function change(patch: Partial<Contact>) {
    form.reset();
    setErrors([]);
    setDraft({ ...draft, ...patch });
  }
  function error(key: string) {
    return errors.includes(key) ? common("errors.VALIDATION_ERROR") : undefined;
  }
  const missingContactCount = [
    value.supportEmail.toLowerCase() !== defaultSupportEmail &&
      Boolean(value.supportEmail),
    Boolean(value.operatorName),
    ...policies.map((policy) => Boolean(value[policy])),
  ].filter((filled) => !filled).length;
  return (
    <SettingsSection>
      <div className="flex min-w-0 flex-col gap-3 [overflow-wrap:anywhere]">
        <div className="min-w-0 border-b border-solid border-border pb-3">
          <h3 className="m-0 text-base font-semibold leading-normal">
            {t("publicContact")}
          </h3>
          <p className="m-0 mt-1 text-sm text-muted-foreground">
            {missingContactCount > 0
              ? t("contactPendingCount", { count: missingContactCount })
              : t("contactComplete")}
          </p>
          {form.error || errors.length || form.pending || dirty ? (
            <div className="m-0 mt-1 text-xs" role="status">
              {form.error || errors.length || form.pending
                ? admin(form.error || errors.length ? "saveFailed" : "saving")
                : t("dirty")}
            </div>
          ) : null}
        </div>
        <form
          className="flex flex-col"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const result = publicContactSchema.safeParse({
              ...draft,
              supportEmail: draft.supportEmail.trim(),
            });
            if (!result.success) {
              setErrors(
                result.error.issues.map((issue) => issue.path.join(".")),
              );
              focusInvalid(event.currentTarget);
              return;
            }
            form.submit(publicContactSchema, result.data, async (input) => {
              const updated = await saveSettings("public_contact", {
                ...input,
                expectedUpdatedAt,
              });
              saved(updated);
              setDraft(updated.public_contact);
              return admin("updated");
            });
          }}
        >
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex min-w-0 flex-col gap-5">
              <div className="flex min-w-0 flex-col gap-3">
                <div className="m-0 text-xs text-muted-foreground">
                  {t("supportEmailDescription")}
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4 @min-[34rem]:grid-cols-2">
                  <InputField
                    type="email"
                    label={t("supportEmail")}
                    required
                    value={draft.supportEmail}
                    readOnly={form.pending}
                    error={error("supportEmail")}
                    onChange={(event) =>
                      change({ supportEmail: event.currentTarget.value })
                    }
                  />
                  <InputField
                    label={t("operatorName")}
                    value={draft.operatorName}
                    readOnly={form.pending}
                    error={error("operatorName")}
                    onChange={(event) =>
                      change({ operatorName: event.currentTarget.value })
                    }
                  />
                </div>
              </div>
              <div className="flex min-w-0 flex-col gap-3">
                <div className="m-0 text-xs text-muted-foreground">
                  {t("policyDatesHint")}
                </div>
                <div className="grid grid-cols-1 gap-4 @min-[42rem]:grid-cols-2">
                  {policies.map((policy) => (
                    <div className="flex min-w-0 flex-col gap-2" key={policy}>
                      <div className="m-0 text-sm font-semibold">
                        {fields("dateGroup", {
                          policy: t(policy),
                          version: legalVersions[policy],
                        })}
                      </div>
                      <div className="grid min-w-0 grid-cols-2 gap-3">
                        {dateFields.map((field) => {
                          const groupLabel = fields("dateGroup", {
                            policy: t(policy),
                            version: legalVersions[policy],
                          });
                          return (
                            <DatePickerField
                              key={field}
                              label={t(field)}
                              ariaLabel={`${groupLabel} · ${t(field)}`}
                              clearLabel={common("clear")}
                              disabled={form.pending}
                              value={draft[policy]?.[field] || null}
                              error={error(`${policy}.${field}`)}
                              onChange={(dateValue) => {
                                const next = {
                                  effectiveOn: "",
                                  updatedOn: "",
                                  ...draft[policy],
                                  version: legalVersions[policy],
                                  [field]: dateValue ?? "",
                                };
                                change({
                                  [policy]:
                                    next.effectiveOn || next.updatedOn
                                      ? next
                                      : undefined,
                                });
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <AdminFeedback {...form} />
            <FormActions>
              <DirtyFormControls
                dirty={dirty}
                pending={form.pending}
                onDiscard={() => {
                  form.reset();
                  setErrors([]);
                  setDraft(value);
                }}
              />
              <Button
                aria-busy={form.pending}
                disabled={!dirty || !!form.pending}
                type="submit"
              >
                {common("save")}
              </Button>
            </FormActions>
          </div>
        </form>
      </div>
    </SettingsSection>
  );
}

export function SiteEditor({
  data,
  saved,
}: {
  data: AdminSettings;
  saved: SavedSettings;
}) {
  const t = useTranslations("Admin.Settings");
  const admin = useTranslations("Admin");
  const common = useTranslations("Business");
  const locale = useLocale();
  const { zone } = useDisplayDates();
  const form = useAdminForm();
  const focusInvalid = useInvalidFieldFocus();
  const [invalid, setInvalid] = useState(false);
  const [domain, setDomain] = useState(
    data.site.deployment?.domain ?? data.site.domain,
  );
  const deploymentFailed =
    data.site.deployment?.status ===
    domainDeploymentSchema.shape.status.enum.failed;
  const dirty = domain !== (data.site.deployment?.domain ?? data.site.domain);
  const [confirmDomain, setConfirmDomain] = useState<string>();
  const commitDomain = (nextDomain: string) =>
    form.submit(siteSettingsSchema, { domain: nextDomain }, async (input) => {
      const updated = await saveSettings("site", {
        ...input,
        expectedUpdatedAt: data.versions?.site,
      });
      saved(updated);
      setDomain(updated.site.domain);
      setConfirmDomain(undefined);
      return admin("updated");
    });
  return (
    <SettingsSection className="h-full">
      <div className="flex h-full min-w-0 flex-col gap-3 [overflow-wrap:anywhere]">
        <div className="min-w-0 border-b border-solid border-border pb-3">
          <h3 className="m-0 text-base font-semibold leading-normal">
            {t("site")}
          </h3>
          <p className="m-0 mt-1 text-xs text-muted-foreground">
            {data.site.domain || admin("showSettings")}
          </p>
        </div>
        <div className="m-0 text-xs text-muted-foreground">
          {t("domainImpact")}
        </div>
        <form
          className="flex flex-1 flex-col"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = siteSettingsSchema.shape.domain.safeParse(domain);
            if (!parsed.success) {
              setInvalid(true);
              focusInvalid(event.currentTarget);
              return;
            }
            const trimmed = parsed.data;
            if (trimmed !== data.site.domain && data.site.domain) {
              setConfirmDomain(trimmed);
              return;
            }
            commitDomain(trimmed);
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <InputField
              label={t("domain")}
              required
              value={domain}
              readOnly={form.pending}
              error={invalid ? t("domainInvalid") : undefined}
              onChange={(event) => {
                form.reset();
                setInvalid(false);
                setDomain(event.currentTarget.value);
              }}
            />
            {data.site.deployment && (
              <div className="m-0 text-sm" role="status">
                {t(deploymentFailed ? "deployFailed" : "deployPending", {
                  domain: data.site.deployment.domain,
                })}
              </div>
            )}
            {data.site.caddySyncedAt ? (
              <div className="flex flex-wrap gap-2">
                <Badge
                  style={{
                    maxWidth: "100%",
                    height: "auto",
                    whiteSpace: "normal",
                  }}
                >
                  {t("caddySynced", {
                    date: formatAdminDate(
                      data.site.caddySyncedAt,
                      locale,
                      zone,
                    ),
                  })}
                </Badge>
                {data.site.domain &&
                  !data.site.deployment &&
                  (data.site.ipAccessClosedAt ? (
                    <Badge
                      style={{
                        maxWidth: "100%",
                        height: "auto",
                        whiteSpace: "normal",
                      }}
                    >
                      {t("ipAccessClosed", {
                        date: formatAdminDate(
                          data.site.ipAccessClosedAt,
                          locale,
                          zone,
                        ),
                      })}
                    </Badge>
                  ) : (
                    <Badge
                      className="border-border bg-transparent text-muted-foreground"
                      style={{
                        maxWidth: "100%",
                        height: "auto",
                        whiteSpace: "normal",
                      }}
                    >
                      {t("ipAccessOpen")}
                    </Badge>
                  ))}
              </div>
            ) : (
              <div className="m-0 text-sm text-muted-foreground">
                {t("caddyPending")}
              </div>
            )}
            <AdminFeedback {...form} />
            <FormActions className="mt-auto">
              <DirtyFormControls
                dirty={dirty}
                pending={form.pending}
                onDiscard={() => {
                  form.reset();
                  setInvalid(false);
                  setDomain(data.site.deployment?.domain ?? data.site.domain);
                }}
              />
              <Button
                aria-busy={form.pending}
                disabled={(!dirty && !data.site.deployment) || !!form.pending}
                type="submit"
              >
                {common("save")}
              </Button>
            </FormActions>
          </div>
        </form>
      </div>
      {confirmDomain && (
        <AdminConfirm
          title={t("domainConfirmTitle")}
          body={
            data.site.domain
              ? `${t("domainConfirmBody", { domain: confirmDomain })} (${data.site.domain} → ${confirmDomain})`
              : t("domainConfirmBody", { domain: confirmDomain })
          }
          confirm={t("confirmOverwrite")}
          busy={form.pending}
          error={form.error}
          onClose={() => setConfirmDomain(undefined)}
          onConfirm={() => commitDomain(confirmDomain)}
        />
      )}
    </SettingsSection>
  );
}
