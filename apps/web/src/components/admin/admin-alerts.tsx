"use client";

import {
  adminAlertTypeSchema,
  alertInputSchema,
  type alertSubscriptionSchema,
  type alertSubscriptionsSchema,
  alertThresholdKeys,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
  alertSubscriptionSchema as responseSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { z } from "zod";
import { NumericField } from "@/components/shadcn/admin-fields";
import { Button } from "@/components/shadcn/button";
import { SelectField } from "@/components/shadcn/editor-fields";
import { Switch } from "@/components/shadcn/switch";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { AdminSection } from "./admin-ui";

const path = "/api/admin/ops/alerts";
const alertRowGrid =
  "md:grid-cols-[minmax(12rem,1fr)_12rem_12rem_2.75rem_auto] md:gap-x-6";

export function AdminAlerts({
  initial,
  onSaved,
}: {
  initial: z.output<typeof alertSubscriptionsSchema>;
  onSaved: () => void;
}) {
  const t = useTranslations("AdminInsights");
  return (
    <AdminSection title={t("alerts")}>
      <p className="m-0 text-sm text-muted-foreground">{t("alertAddress")}</p>
      <div
        className={`min-w-0 overflow-hidden rounded-control border border-solid border-border md:grid ${alertRowGrid}`}
      >
        <div
          aria-hidden="true"
          className="hidden border-b border-solid border-border bg-muted px-4 py-2 text-xs font-semibold text-muted-foreground md:col-span-full md:grid md:grid-cols-subgrid md:items-center"
        >
          <span>{t("alertColumns.type")}</span>
          <span>{t("alertColumns.threshold")}</span>
          <span>{t("alertColumns.cooldown")}</span>
          <span className="text-center">{t("alertColumns.enabled")}</span>
          <span className="text-end">{t("alertColumns.actions")}</span>
        </div>
        <div className="divide-y divide-border md:contents">
          {initial.items.map((item) => (
            <SubscriptionForm
              key={item.alertType}
              item={item}
              onSaved={onSaved}
            />
          ))}
        </div>
      </div>
    </AdminSection>
  );
}

function SubscriptionForm({
  item,
  onSaved,
}: {
  item: z.output<typeof alertSubscriptionSchema>;
  onSaved: () => void;
}) {
  const t = useTranslations("AdminInsights");
  const settings = useTranslations("Admin.Settings");
  const key = alertThresholdKeys[item.alertType];
  const [active, setActive] = useState(item.enabled);
  const [enabled, setEnabled] = useState(item.enabled);
  const [value, setValue] = useState<number | string>(
    item.threshold?.[key] ??
      Object.values(defaultAlertThresholds[item.alertType])[0] ??
      1,
  );
  const initialCooldownSeconds =
    item.cooldownSeconds ?? DEFAULT_ALERT_COOLDOWN_SECONDS;
  const [cooldownHours, setCooldownHours] = useState<number | string>(() => {
    const hours = initialCooldownSeconds / 3600;
    return Number.isInteger(hours) ? hours : Number(hours.toFixed(2));
  });
  const [baseline, setBaseline] = useState({ value, cooldownHours });
  const dirty =
    enabled !== active ||
    value !== baseline.value ||
    cooldownHours !== baseline.cooldownHours;
  const [saved, setSaved] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const focusInvalid = useInvalidFieldFocus();
  const cooldownSeconds =
    typeof cooldownHours === "number" && Number.isFinite(cooldownHours)
      ? Math.round(cooldownHours * 3600)
      : cooldownHours;
  const parsed = alertInputSchema.safeParse({
    enabled,
    threshold: { [key]: value },
    cooldownSeconds,
  });
  const fieldError = (field: "threshold" | "cooldownSeconds") =>
    submitted &&
    !parsed.success &&
    parsed.error.issues.some((issue) => issue.path[0] === field)
      ? t("invalidPositive")
      : undefined;
  const action = useWorkspaceAction();
  function changed() {
    action.clear();
    setSaved(false);
  }
  const label = t(`alertTypes.${item.alertType}`);
  const thresholdLabel = t(`thresholds.${key}`);
  const hint =
    item.alertType === adminAlertTypeSchema.enum.redis_unavailable
      ? t("redisHint")
      : item.alertType === adminAlertTypeSchema.enum.outbox_backlog
        ? t("dispatchHint")
        : undefined;
  const thresholdError = fieldError("threshold");
  const cooldownError = fieldError("cooldownSeconds");

  return (
    <form
      className="min-w-0 border-b border-solid border-border px-4 py-2.5 last:border-b-0 [overflow-wrap:anywhere] md:col-span-full md:grid md:grid-cols-subgrid md:items-center"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        setSubmitted(true);
        if (!parsed.success) {
          focusInvalid(event.currentTarget);
          return;
        }
        void action.run(async () => {
          const savedItem = await workspaceRequest(
            `${path}/subscriptions/${item.alertType}`,
            responseSchema,
            jsonMutation("PUT", parsed.data),
          );
          setSubmitted(false);
          setActive(savedItem.enabled);
          setBaseline({ value, cooldownHours });
          setSaved(true);
          onSaved();
        });
      }}
    >
      <div className="grid min-w-0 grid-cols-1 items-center gap-2.5 md:contents">
        <div className="min-w-0">
          <h4 className="m-0 text-sm font-semibold leading-snug">{label}</h4>
          <p
            className="m-0 truncate text-xs leading-snug text-muted-foreground"
            title={hint ?? thresholdLabel}
          >
            {thresholdLabel}
          </p>
        </div>
        <div className="min-w-0">
          {item.alertType === adminAlertTypeSchema.enum.redis_unavailable ? (
            <SelectField
              aria-label={thresholdLabel}
              options={["1", "2"].map((count) => ({
                value: count,
                label: t("thresholdUnits.instanceOption", { count }),
              }))}
              value={String(value)}
              disabled={action.pending}
              onChange={(v) => {
                if (v) {
                  changed();
                  setValue(Number(v));
                }
              }}
            />
          ) : (
            <NumericField
              aria-label={thresholdLabel}
              suffix={t(`thresholdUnits.${key}`)}
              error={thresholdError}
              value={value}
              disabled={action.pending}
              onChange={(v) => {
                changed();
                setValue(v);
              }}
              min={1}
            />
          )}
        </div>
        <div className="min-w-0">
          <NumericField
            aria-label={`${t("cooldown")}（${t("settingsForm.hoursUnit")}）`}
            suffix={t("settingsForm.hoursUnit")}
            error={cooldownError}
            value={cooldownHours}
            disabled={action.pending}
            onChange={(v) => {
              changed();
              setCooldownHours(v);
            }}
            min={0.01}
            step="any"
          />
        </div>
        <div className="flex items-center md:justify-center">
          <Switch
            aria-label={label}
            checked={enabled}
            disabled={action.pending}
            onCheckedChange={(checked) => {
              changed();
              setEnabled(checked);
            }}
          />
        </div>
        <div className="flex items-center justify-end gap-1.5">
          {dirty && (
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={action.pending}
              onClick={(event) => {
                event.currentTarget.form?.querySelector("input")?.focus();
                changed();
                setSubmitted(false);
                setEnabled(active);
                setValue(baseline.value);
                setCooldownHours(baseline.cooldownHours);
              }}
            >
              {settings("discardEdits")}
            </Button>
          )}
          <Button
            size="sm"
            aria-busy={action.pending}
            disabled={!dirty || !!action.pending}
            type="submit"
          >
            {t("save")}
          </Button>
        </div>
      </div>
      {(action.error || saved) && (
        <div className="mt-2 space-y-1 md:col-span-full">
          <BusinessError error={action.error} />
          {saved && <BusinessNotice>{t("saved")}</BusinessNotice>}
        </div>
      )}
    </form>
  );
}
