"use client";

import {
  type AdminSettings,
  aiProtocolSchema,
  aiSettingsInputSchema,
  aiTestResultSchema,
  smtpSettingsInputSchema,
  smtpTestInputSchema,
  smtpTestResultSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { NumericField } from "@/components/shadcn/admin-fields";
import { Button } from "@/components/shadcn/button";
import { InputField, SelectField } from "@/components/shadcn/editor-fields";
import { saveSettings } from "@/features/admin/settings/api";
import { jsonMutation, workspaceRequest } from "@/lib/workspace-api";
import {
  ConnectionPanel,
  useConnectionActions,
} from "./admin-connection-panel";
import { SecretField } from "./admin-settings-fields";
import { AdminFeedback } from "./admin-ui";
import { AiModelField } from "./ai-model-picker";

export function AdminConnectionSettings({
  service,
  initial,
}: {
  service: "ai" | "smtp";
  initial: AdminSettings;
}) {
  return service === "ai" ? (
    <AiEditor initial={initial.ai} />
  ) : (
    <SmtpEditor initial={initial.smtp} />
  );
}

function AiEditor({ initial }: { initial: AdminSettings["ai"] }) {
  const t = useTranslations("Admin.Settings");
  const labels = useTranslations("AdminInsights.connections");
  const admin = useTranslations("Admin");
  const actions = useConnectionActions();
  const { form, test, busy, reset } = actions;
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(initial);
  const [key, setKey] = useState("");
  const { baseUrl, model, protocol, enabled } = values;
  const input = {
    baseUrl,
    model,
    protocol,
    enabled,
    apiKey: key.trim() ? key : undefined,
  };
  function edit(next: Partial<typeof values>) {
    reset();
    setValues({ ...values, ...next });
  }
  function restore(value: typeof saved) {
    actions.renew((n) => n + 1);
    reset();
    setValues(value);
    setKey("");
  }
  function commit() {
    form.submit(aiSettingsInputSchema, input, async (parsed) => {
      const updated = await saveSettings("ai", parsed);
      setSaved(updated.ai);
      restore(updated.ai);
      return admin("updated");
    });
  }
  function verify() {
    if (!actions.validate(aiSettingsInputSchema, input)) return;
    test.submit(aiSettingsInputSchema, input, async (parsed) => {
      const result = await workspaceRequest(
        "/api/admin/settings/ai/test",
        aiTestResultSchema,
        jsonMutation("POST", parsed),
      );
      return actions.mock
        ? labels("mockAi", { path: result.path })
        : t("aiTestPassed", { path: result.path });
    });
  }
  return (
    <ConnectionPanel
      kind="ai"
      detail={saved.model}
      actions={actions}
      active={saved.enabled}
      enabled={enabled}
      hasSecret={saved.hasSecret}
      configured={Boolean(saved.baseUrl || saved.model || saved.hasSecret)}
      dirty={
        Boolean(key.trim()) ||
        enabled !== saved.enabled ||
        model !== saved.model ||
        protocol !== saved.protocol ||
        baseUrl !== saved.baseUrl
      }
      toggle={(enabled) => edit({ enabled })}
      commit={commit}
      restore={() => restore(saved)}
      footerStart={
        <Button
          size="sm"
          variant="outline"
          aria-busy={test.pending}
          disabled={form.pending || !!test.pending}
          type="button"
          onClick={verify}
        >
          {admin("testConnection")}
        </Button>
      }
    >
      <form
        noValidate
        id="ai-save"
        onSubmit={(event) => {
          event.preventDefault();
          actions.submit(
            aiSettingsInputSchema,
            input,
            Boolean(saved.hasSecret && key.trim()),
            commit,
          );
        }}
      >
        <fieldset
          className="m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0"
          disabled={busy}
        >
          <div className="grid min-w-0 grid-cols-1 items-start gap-3 @min-[30rem]:grid-cols-[minmax(0,1fr)_13rem]">
            <InputField
              label={t("baseUrl")}
              error={actions.fieldError("baseUrl")}
              value={baseUrl}
              onChange={(event) =>
                edit({ baseUrl: event.currentTarget.value.trim() })
              }
            />
            <SelectField
              label={t("protocol")}
              disabled={busy}
              value={protocol}
              options={aiProtocolSchema.options.map((value) => ({
                value,
                label: t(`protocols.${value}`),
              }))}
              onChange={(value) => {
                const next = aiProtocolSchema.safeParse(value);
                if (next.success) edit({ protocol: next.data });
              }}
            />
          </div>
          <SecretField
            key={actions.revision}
            label={t("apiKey")}
            error={actions.fieldError("apiKey")}
            value={key}
            hasSecret={saved.hasSecret}
            onChange={(value) => {
              reset();
              setKey(value);
            }}
          />
          <AiModelField
            label={t("model")}
            error={actions.fieldError("model")}
            value={model}
            disabled={busy}
            baseUrl={baseUrl}
            protocol={protocol}
            apiKey={key}
            onChange={(nextModel) => edit({ model: nextModel })}
          />
          <AdminFeedback {...test} />
        </fieldset>
      </form>
    </ConnectionPanel>
  );
}

function draft(smtp: AdminSettings["smtp"]) {
  return {
    host: smtp.host,
    port: smtp.port as number | string,
    from: smtp.from,
    username: smtp.username,
    enabled: smtp.enabled,
  };
}

function SmtpEditor({ initial }: { initial: AdminSettings["smtp"] }) {
  const t = useTranslations("Admin.Settings");
  const labels = useTranslations("AdminInsights.connections");
  const admin = useTranslations("Admin");
  const actions = useConnectionActions();
  const { form, test, busy, reset } = actions;
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(() => draft(initial));
  const [password, setPassword] = useState("");
  const [to, setTo] = useState("");
  const input = { ...values, password: password.trim() ? password : undefined };
  function edit(next: Partial<typeof values>) {
    reset();
    setValues({ ...values, ...next });
  }
  function restore(value: typeof saved) {
    actions.renew((n) => n + 1);
    reset();
    setValues(draft(value));
    setPassword("");
    setTo("");
  }
  function commit() {
    form.submit(smtpSettingsInputSchema, input, async (parsed) => {
      const updated = await saveSettings("smtp", parsed);
      setSaved(updated.smtp);
      restore(updated.smtp);
      return admin("updated");
    });
  }
  function verify() {
    if (!actions.validate(smtpTestInputSchema, { ...input, to })) return;
    test.submit(smtpTestInputSchema, { ...input, to }, async (parsed) => {
      const result = await workspaceRequest(
        "/api/admin/settings/smtp/test",
        smtpTestResultSchema,
        jsonMutation("POST", parsed),
      );
      return actions.mock
        ? labels("mockMail", { email: result.to })
        : t("smtpTestPassed", { email: result.to });
    });
  }
  return (
    <ConnectionPanel
      kind="smtp"
      detail={saved.host}
      temporary={Boolean(to)}
      actions={actions}
      active={saved.enabled}
      enabled={values.enabled}
      hasSecret={saved.hasSecret}
      configured={Boolean(saved.from || saved.host || saved.hasSecret)}
      dirty={
        Boolean(password.trim()) ||
        Object.entries(values).some(
          ([field, val]) => saved[field as keyof typeof values] !== val,
        )
      }
      toggle={(enabled) => edit({ enabled })}
      commit={commit}
      restore={() => restore(saved)}
    >
      <form
        id="smtp-save"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          actions.submit(
            smtpSettingsInputSchema,
            input,
            Boolean(saved.hasSecret && password.trim()),
            commit,
          );
        }}
      >
        <fieldset
          className="m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0"
          disabled={busy}
        >
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_8rem] items-start gap-3">
            <InputField
              label={t("host")}
              error={actions.fieldError("host")}
              value={values.host}
              onChange={(event) => edit({ host: event.currentTarget.value })}
            />
            <NumericField
              label={t("port")}
              error={actions.fieldError("port")}
              min={smtpSettingsInputSchema.shape.port.minValue ?? undefined}
              max={smtpSettingsInputSchema.shape.port.maxValue ?? undefined}
              value={values.port}
              onChange={(port) => edit({ port })}
            />
          </div>
          <div className="grid min-w-0 grid-cols-1 items-end gap-3 @min-[30rem]:grid-cols-2">
            <InputField
              label={t("username")}
              error={actions.fieldError("username")}
              value={values.username}
              onChange={(event) =>
                edit({ username: event.currentTarget.value })
              }
            />
            <div className="min-w-0">
              <SecretField
                key={actions.revision}
                label={t("password")}
                error={actions.fieldError("password")}
                value={password}
                hasSecret={saved.hasSecret}
                onChange={(value) => {
                  reset();
                  setPassword(value);
                }}
              />
            </div>
          </div>
        </fieldset>
      </form>
      <div className="min-w-0 space-y-2 border-t border-solid border-border pt-3 [overflow-wrap:anywhere]">
        <div className="grid min-w-0 grid-cols-1 items-end gap-3 @min-[34rem]:grid-cols-2">
          <InputField
            form="smtp-save"
            disabled={busy}
            type="email"
            label={t("from")}
            error={actions.fieldError("from")}
            value={values.from}
            onChange={(event) => edit({ from: event.currentTarget.value })}
          />
          <form
            noValidate
            className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) verify();
            }}
          >
            <div className="grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_auto_auto_auto] gap-x-[9px] gap-y-0 @max-[26rem]:flex @max-[26rem]:flex-col @max-[26rem]:gap-[9px] [&>button]:col-start-2 [&>button]:row-start-2 [&>button]:self-center @max-[26rem]:[&>button]:w-full [&>div]:row-span-4 [&>div]:grid [&>div]:min-w-0 [&>div]:grid-cols-[minmax(0,1fr)] [&>div]:grid-rows-subgrid [&>div]:gap-y-0 @max-[26rem]:[&>div]:block @max-[26rem]:[&>div]:w-full [&_label]:self-end">
              <InputField
                disabled={busy}
                label={t("recipient")}
                error={actions.fieldError("to")}
                type="email"
                required
                value={to}
                onChange={(event) => {
                  reset();
                  setTo(event.currentTarget.value);
                }}
              />
              <Button
                variant="outline"
                aria-busy={test.pending}
                disabled={form.pending || !!test.pending}
                type="submit"
              >
                {t("sendTest")}
              </Button>
            </div>
          </form>
        </div>
        <AdminFeedback {...test} />
      </div>
    </ConnectionPanel>
  );
}
