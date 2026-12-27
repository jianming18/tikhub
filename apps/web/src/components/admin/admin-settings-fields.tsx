"use client";

import type { AdminSettings } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { PasswordField } from "@/components/shadcn/editor-fields";
import { AdminConfirm, type useAdminForm } from "./admin-ui";

export type SavedSettings = (settings: AdminSettings) => void;

export function SecretField({
  label,
  hasSecret,
  readOnly,
  error,
  value,
  onChange,
}: {
  label: string;
  hasSecret: boolean;
  readOnly?: boolean;
  error?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("Admin");
  return (
    <PasswordField
      label={label}
      value={value}
      readOnly={readOnly}
      error={error}
      placeholder={hasSecret ? t("keepSecret") : undefined}
      autoComplete="new-password"
      toggleLabel={t("toggleSecret")}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  );
}

export function SecretConfirm({
  open,
  service,
  form,
  onClose,
  onConfirm,
}: {
  open: boolean;
  service: string;
  form: ReturnType<typeof useAdminForm>;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("Admin.Settings");
  if (!open) return null;
  return (
    <AdminConfirm
      title={`${service} · ${t("secretConfirmTitle")}`}
      body={t("secretConfirmBody")}
      confirm={t("confirmOverwrite")}
      busy={form.pending}
      error={form.error}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
