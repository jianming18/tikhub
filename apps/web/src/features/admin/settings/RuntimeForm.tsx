"use client";

import {
  type AdminSettings,
  RECOMMENDED_RUNTIME_SETTINGS,
  registrationSettingsSchema,
  schedulerSettingsSchema,
  storagePolicySchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { AdminFeedback, useAdminForm } from "@/components/admin/admin-ui";
import { SettingsSection } from "@/components/admin/settings-section";
import { NumericField } from "@/components/shadcn/admin-fields";
import { Button } from "@/components/shadcn/button";
import { FeatureSwitch, FormActions } from "@/components/shadcn/form-actions";
import { cn } from "@/lib/cn";
import { saveSettings } from "./api";

type SystemKey = "auth" | "scheduler" | "storage_policy";
type Saved = (section: SystemKey, settings: AdminSettings) => void;

export function AdminSystemSettings({
  initial,
  general = false,
}: {
  initial: AdminSettings;
  general?: boolean;
}) {
  const [updated, setUpdated] = useState<
    Partial<Pick<AdminSettings, SystemKey>>
  >({});
  const [versions, setVersions] = useState<
    Partial<Record<SystemKey, string | null>>
  >({});
  const data = { ...initial, ...updated };
  const versionFor = (section: SystemKey) =>
    Object.hasOwn(versions, section)
      ? versions[section]
      : initial.versions?.[section];
  const saved: Saved = (section, response) => {
    // 各区可并行保存，较早的整份响应不能覆盖其他区刚保存的值。
    setUpdated((current) => ({ ...current, [section]: response[section] }));
    const nextVersion = response.versions?.[section];
    if (nextVersion !== undefined) {
      setVersions((current) => ({ ...current, [section]: nextVersion }));
    }
  };
  return (
    <div
      className={cn(
        "flex min-w-0 scroll-mt-20 flex-col gap-4 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-focus",
        "[&_.text-xs]:font-medium [&_.text-xs]:text-primary [&_[data-editor-panel]]:min-w-0 [&_[data-editor-panel]]:rounded-panel [&_[data-editor-panel]]:border [&_[data-editor-panel]]:border-solid [&_[data-editor-panel]]:border-border [&_[data-editor-panel]]:bg-panel [&_[data-editor-panel]]:p-[var(--panel-padding)] [&_[data-editor-panel]]:text-xs [&_[data-editor-panel]]:[overflow-wrap:anywhere]",
        "[&_input]:scroll-my-24 [&_input]:tabular-nums [&_small]:block [&_small]:text-xs [&_small]:leading-normal [&_small]:text-muted-foreground",
      )}
    >
      {general ? (
        <RegistrationEditor
          enabled={data.auth.registrationEnabled}
          expectedUpdatedAt={versionFor("auth")}
          saved={saved}
        />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 [&_[data-admin-number]]:max-w-none">
          <RuntimeSettings
            storage={data.storage_policy}
            scheduler={data.scheduler}
            versionFor={versionFor}
            saved={saved}
          />
        </div>
      )}
    </div>
  );
}

function RegistrationEditor({
  enabled,
  expectedUpdatedAt,
  saved,
}: {
  enabled: boolean;
  expectedUpdatedAt?: string | null;
  saved: Saved;
}) {
  const t = useTranslations("Admin.Settings");
  const admin = useTranslations("Admin");
  const common = useTranslations("Business");
  const auth = useAdminForm();
  const toggle = useRef<HTMLButtonElement>(null);
  const [registrationEnabled, setRegistrationEnabled] = useState(enabled);
  const dirty = registrationEnabled !== enabled;
  const hasFooter = dirty || Boolean(auth.error) || Boolean(auth.notice);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        auth.submit(
          registrationSettingsSchema,
          { registrationEnabled },
          async (input) => {
            saved(
              "auth",
              await saveSettings("auth", { ...input, expectedUpdatedAt }),
            );
            return admin("updated");
          },
        );
      }}
    >
      <SettingsSection>
        <div className="flex min-w-0 flex-col gap-3 [overflow-wrap:anywhere]">
          <div
            className={cn(
              "flex min-w-0 flex-wrap items-center justify-between gap-2",
              hasFooter && "border-b border-solid border-border pb-3",
            )}
          >
            <h3 className="m-0 text-base font-semibold leading-normal">
              {t("registration")}
            </h3>
            <FeatureSwitch
              ref={toggle}
              active={enabled}
              aria-label={t("registrationEnabled")}
              checked={registrationEnabled}
              disabled={auth.pending}
              onCheckedChange={(checked) => {
                auth.reset();
                setRegistrationEnabled(checked);
              }}
            />
          </div>
          {hasFooter && (
            <div className="flex flex-col gap-3">
              <AdminFeedback {...auth} />
              {dirty && (
                <FormActions>
                  <Discard
                    pending={auth.pending}
                    onClick={() => {
                      auth.reset();
                      setRegistrationEnabled(enabled);
                      toggle.current?.focus();
                    }}
                  />
                  <Button
                    aria-busy={auth.pending}
                    disabled={!!auth.pending}
                    type="submit"
                  >
                    {common("save")}
                  </Button>
                </FormActions>
              )}
            </div>
          )}
        </div>
      </SettingsSection>
    </form>
  );
}

function Discard({
  pending,
  onClick,
}: {
  pending: boolean;
  onClick: () => void;
}) {
  const t = useTranslations("Admin.Settings");
  return (
    <>
      <div className="m-0 text-xs" role="status">
        {t("dirty")}
      </div>
      <Button
        variant="outline"
        type="button"
        disabled={pending}
        onClick={onClick}
      >
        {t("discardEdits")}
      </Button>
    </>
  );
}

const combinedSchema = storagePolicySchema.extend(
  schedulerSettingsSchema.shape,
);
const rules = combinedSchema.shape;
const fields: (
  | keyof AdminSettings["scheduler"]
  | keyof AdminSettings["storage_policy"]
)[] = [
  "activeWindowDays",
  "syncIntervalHours",
  "syncCooldownHours",
  "retentionDays",
  "unpublishedRetentionDays",
  "publishConcurrency",
  "syncConcurrency",
  "cleanupConcurrency",
];
const storageFields = Object.keys(
  storagePolicySchema.shape,
) as (keyof AdminSettings["storage_policy"])[];
const schedulerFields = Object.keys(
  schedulerSettingsSchema.shape,
) as (keyof AdminSettings["scheduler"])[];

function RuntimeSettings({
  storage,
  scheduler,
  versionFor,
  saved,
}: {
  storage: AdminSettings["storage_policy"];
  scheduler: AdminSettings["scheduler"];
  versionFor: (section: SystemKey) => string | null | undefined;
  saved: Saved;
}) {
  const t = useTranslations("Admin.Settings");
  const admin = useTranslations("Admin");
  const common = useTranslations("Business");
  const form = useAdminForm();
  const editor = useRef<HTMLFormElement>(null);
  const stored: Record<string, number> = { ...storage, ...scheduler };
  const [values, setValues] = useState<Record<string, number | string>>(stored);
  const runtime = useTranslations("AdminInsights.runtime");
  const storageDirty = storageFields.some(
    (field) => values[field] !== stored[field],
  );
  const schedulerDirty = schedulerFields.some(
    (field) => values[field] !== stored[field],
  );
  const firstChange = fields.find((field) => values[field] !== stored[field]);
  const dirty = storageDirty || schedulerDirty;
  const atRecommended = fields.every(
    (field) => values[field] === RECOMMENDED_RUNTIME_SETTINGS[field],
  );
  const units = useTranslations("AdminInsights.settingsForm");
  const thresholdUnits = useTranslations("AdminInsights.thresholdUnits");
  const unit = (field: string, value?: number | string) =>
    field.endsWith("Days")
      ? units("daysUnit", {
          count: Number.isFinite(Number(value)) ? Number(value) : 0,
        })
      : field.endsWith("Hours")
        ? units("hoursUnit")
        : field.endsWith("Concurrency")
          ? thresholdUnits("readyJobs")
          : "";
  const invalid = fields.filter(
    (field) => !rules[field].safeParse(values[field]).success,
  );
  return (
    <SettingsSection>
      <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-solid border-border pb-3">
          <h3 className="m-0 text-base font-semibold leading-normal">
            {t("scheduler")}
          </h3>
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={atRecommended || Boolean(form.pending)}
            onClick={() => {
              form.reset();
              setValues({ ...RECOMMENDED_RUNTIME_SETTINGS });
            }}
          >
            {t("restoreRecommended")}
          </Button>
        </div>
        <form
          ref={editor}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (invalid.length) {
              event.currentTarget
                .querySelector<HTMLInputElement>(`input[name="${invalid[0]}"]`)
                ?.focus();
              return;
            }
            form.submit(combinedSchema, values, async (input) => {
              const payload: Record<string, unknown> = {};
              if (storageDirty) {
                const storageInput = Object.fromEntries(
                  storageFields.map((field) => [field, input[field]]),
                ) as AdminSettings["storage_policy"];
                payload.storage_policy = {
                  ...storageInput,
                  expectedUpdatedAt: versionFor("storage_policy") ?? null,
                };
              }
              if (schedulerDirty) {
                const schedulerInput = Object.fromEntries(
                  schedulerFields.map((field) => [field, input[field]]),
                ) as AdminSettings["scheduler"];
                payload.scheduler = {
                  ...schedulerInput,
                  expectedUpdatedAt: versionFor("scheduler") ?? null,
                };
              }
              const response = await saveSettings("runtime", payload);
              if (storageDirty) saved("storage_policy", response);
              if (schedulerDirty) saved("scheduler", response);
              return admin("updated");
            });
          }}
        >
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid min-w-0 grid-cols-2 items-start gap-4 md:grid-cols-4">
              {fields.map((field) => {
                const rule = rules[field];
                const bounds = "unwrap" in rule ? rule.unwrap() : rule;
                const min = bounds.minValue ?? undefined;
                const max = bounds.maxValue ?? undefined;
                return (
                  <NumericField
                    name={field}
                    suffix={
                      unit(field, values[field])
                        ? ` ${unit(field, values[field])}`
                        : undefined
                    }
                    aria-label={[
                      t(`numbers.${field}`),
                      unit(field, values[field]),
                    ]
                      .join(" ")
                      .trim()}
                    key={field}
                    label={t(`numbers.${field}`)}
                    value={values[field]}
                    description={
                      values[field] !== stored[field]
                        ? runtime("savedValue", {
                            value: stored[field],
                          })
                        : undefined
                    }
                    required
                    disabled={form.pending}
                    min={min}
                    max={max}
                    error={
                      invalid.includes(field)
                        ? t("integerRange", {
                            min: min ?? "—",
                            max: max ?? "—",
                          })
                        : undefined
                    }
                    onChange={(value) => {
                      form.reset();
                      setValues((previous) => ({
                        ...previous,
                        [field]: value,
                      }));
                    }}
                  />
                );
              })}
            </div>
            <AdminFeedback {...form} />
            <FormActions>
              <Button
                aria-busy={form.pending}
                disabled={!dirty || !!form.pending}
                type="submit"
              >
                {common("save")}
              </Button>
              {dirty && (
                <Discard
                  pending={form.pending}
                  onClick={() => {
                    form.reset();
                    setValues(stored);
                    editor.current
                      ?.querySelector<HTMLInputElement>(
                        `input[name="${firstChange}"]`,
                      )
                      ?.focus();
                  }}
                />
              )}
            </FormActions>
          </div>
        </form>
      </div>
    </SettingsSection>
  );
}
