"use client";

import { smtpSettingsInputSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import type { ZodType } from "zod";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { FeatureSwitch } from "@/components/shadcn/form-actions";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import { cn } from "@/lib/cn";
import { useDevSession } from "@/lib/dev-session";
import { SecretConfirm } from "./admin-settings-fields";
import { AdminFeedback, useAdminForm } from "./admin-ui";

export function useConnectionActions() {
  const form = useAdminForm();
  const test = useAdminForm();
  const [confirm, setConfirm] = useState(false);
  const { mock } = useDevSession();
  const panel = useRef<HTMLElement>(null);
  const focusInvalid = useInvalidFieldFocus();
  const [revision, renew] = useState(0);
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const labels = useTranslations("AdminInsights.connections");
  function validate(schema: ZodType, input: unknown) {
    const result = schema.safeParse(input);
    form.reset();
    test.reset();
    setErrors(new Set(result.error?.issues.map(({ path }) => String(path[0]))));
    // SMTP 测试同时校验连接配置和收件地址，焦点查找范围包含本栏两个表单。
    if (!result.success && panel.current) focusInvalid(panel.current);
    return result.success;
  }
  function fieldError(field: string) {
    if (!errors.has(field)) return;
    if (field === "to" || field === "from") return labels("invalidEmail");
    if (field === "baseUrl") return labels("invalidUrl");
    if (field === "port") {
      const { minValue: min, maxValue: max } =
        smtpSettingsInputSchema.shape.port;
      if (min !== null && max !== null)
        return labels("invalidPort", { min, max });
    }
    return labels("invalidField");
  }
  const busy = form.pending || test.pending;
  function submit(
    schema: ZodType,
    input: unknown,
    confirmOverwrite: boolean,
    commit: () => void,
  ) {
    if (busy) return;
    if (!validate(schema, input)) return;
    if (confirmOverwrite) {
      setConfirm(true);
      return;
    }
    commit();
  }
  return {
    form,
    test,
    confirm,
    setConfirm,
    mock,
    panel,
    revision,
    renew,
    validate,
    submit,
    invalid: errors.size > 0,
    fieldError,
    busy,
    reset: () => {
      setErrors(new Set());
      form.reset();
      test.reset();
      setConfirm(false);
    },
  };
}

type Actions = ReturnType<typeof useConnectionActions>;
type ConnectionProps = {
  kind: "ai" | "smtp";
  actions: Actions;
  active: boolean;
  enabled: boolean;
  hasSecret: boolean;
  configured: boolean;
  detail: string;
  temporary?: boolean;
  dirty: boolean;
  toggle: (enabled: boolean) => void;
  commit: () => void;
  restore: () => void;
  footerStart?: ReactNode;
  children: ReactNode;
};

export function ConnectionPanel({
  kind,
  actions,
  active,
  enabled,
  temporary,
  dirty,
  toggle,
  commit,
  restore,
  footerStart,
  children,
}: ConnectionProps) {
  const t = useTranslations("Admin.Settings");
  const labels = useTranslations("AdminInsights.connections");
  const { form, test, confirm, setConfirm, busy } = actions;
  const business = useTranslations("Business");
  const ai = kind === "ai";
  return (
    <section
      data-editor-panel=""
      className={cn(
        "min-w-0 grid grid-cols-[minmax(0,1fr)] gap-y-2 rounded-panel border border-solid border-border bg-panel p-[var(--panel-padding)] tabular-nums [overflow-wrap:anywhere]",
        "[&_fieldset]:gap-2 [&_form_label]:block [&_label]:text-sm",
      )}
      ref={actions.panel}
      aria-label={t(kind)}
    >
      <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
        <div className="min-w-0 border-b border-solid border-border pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-base font-semibold leading-normal">
              {t(kind)}
            </h3>
            <Badge>
              {business("featureState", { state: active ? "active" : "off" })}
            </Badge>
          </div>
          {ai && (
            <p className="m-0 mt-1 text-xs text-muted-foreground">
              {t("aiStateless")}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="@container flex flex-col gap-2.5">
            {children}
            {!confirm && <AdminFeedback {...form} />}
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-solid border-border pt-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {footerStart}
              {(dirty || temporary) && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    restore();
                    actions.panel.current?.querySelector("input")?.focus();
                  }}
                >
                  {labels("reset")}
                </Button>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <FeatureSwitch
                disabled={busy}
                active={active}
                checked={enabled}
                aria-label={t(ai ? "aiEnabled" : "smtpEnabled")}
                onCheckedChange={(checked) => toggle(checked)}
              />
              <Button
                size="sm"
                aria-busy={form.pending}
                disabled={!dirty || test.pending || !!form.pending}
                type="submit"
                form={`${kind}-save`}
              >
                {labels(ai ? "saveAi" : "saveMail")}
              </Button>
            </div>
          </div>
        </div>
      </div>
      <SecretConfirm
        open={confirm}
        service={t(kind)}
        form={form}
        onClose={() => setConfirm(false)}
        onConfirm={commit}
      />
    </section>
  );
}
