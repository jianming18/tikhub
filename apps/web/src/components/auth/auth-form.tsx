"use client";

import { IconEye, IconEyeOff, IconLoader } from "@tabler/icons-react";
import {
  authSuccessSchema,
  ERROR_CODES,
  type ErrorCode,
  legalVersions,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import {
  type ComponentProps,
  type FormEvent,
  type Ref,
  useId,
  useRef,
  useState,
} from "react";
import type { z } from "zod";
import { Button } from "@/components/shadcn/button";
import { Checkbox } from "@/components/shadcn/checkbox";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { fetchApi, jsonPost } from "@/lib/api-fetch";
import { reportClientError } from "@/lib/client-errors";
import { AuthError } from "./auth-messages";

export function AuthField({
  label,
  description,
  error,
  type,
  ...props
}: ComponentProps<"input"> & {
  label: string;
  description?: string;
  error?: string;
}) {
  const t = useTranslations("Auth");
  const id = useId();
  const [visible, setVisible] = useState(false);
  const password = type === "password";
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>
        {label}
        {props.required && <span aria-hidden> *</span>}
      </Label>
      <div className="relative">
        <Input
          {...props}
          type={password && visible ? "text" : type}
          id={id}
          className={password ? "pr-12" : undefined}
          aria-invalid={!!error}
          aria-describedby={description || error ? `${id}-help` : undefined}
        />
        {password && (
          <Button
            size="icon"
            variant="ghost"
            className="absolute right-1 top-0"
            aria-label={t("togglePassword")}
            aria-pressed={visible}
            disabled={props.disabled}
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? <IconEyeOff size={18} /> : <IconEye size={18} />}
          </Button>
        )}
      </div>
      <div id={`${id}-help`} className="text-xs empty:hidden">
        {description && (
          <div className="text-muted-foreground">{description}</div>
        )}
        {error && (
          <div className="font-semibold" role="alert">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
type Field = "email" | "name" | "password" | "confirmPassword";

export function AuthForm<T extends z.ZodType>({
  schema,
  fields,
  path,
  submitLabel,
  onSuccess,
  onInvalidReset,
  setupToken,
  resetToken,
  disabled = false,
}: {
  schema: T;
  fields: readonly Field[];
  path: string;
  submitLabel: string;
  onSuccess: () => void;
  onInvalidReset?: () => void;
  setupToken?: string;
  resetToken?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("Auth");
  const register = path === "/api/auth/sign-up/email";
  const signIn = path === "/api/auth/sign-in/email";
  const [errors, setErrors] = useState<
    Partial<Record<Field | "acceptedPolicies", string>>
  >({});
  const [error, setError] = useState<ErrorCode | "NETWORK">();
  const [pending, setPending] = useState(false);
  const consentRef = useRef<HTMLButtonElement>(null);

  function parseForm(element: HTMLFormElement) {
    const data = new FormData(element);
    return schema.safeParse({
      ...Object.fromEntries(data),
      ...(resetToken ? { token: resetToken } : {}),
      ...(register
        ? {
            acceptedPolicies: data.has("acceptedPolicies"),
            termsVersion: legalVersions.terms,
            privacyVersion: legalVersions.privacy,
          }
        : {}),
    });
  }

  function edit(field: Field, form: HTMLFormElement | null) {
    setError(undefined);
    if (!form) return;
    const confirm = form.elements.namedItem("confirmPassword");
    const checkConfirmation =
      (field === "password" || field === "confirmPassword") &&
      confirm instanceof HTMLInputElement &&
      (confirm.value || errors.confirmPassword);
    if (!errors[field] && !checkConfirmation) return;
    const result = parseForm(form);
    const invalid = new Set(result.error?.issues.map(({ path }) => path[0]));
    setErrors((previous) => ({
      ...previous,
      [field]: invalid.has(field) ? previous[field] : undefined,
      ...(checkConfirmation && {
        confirmPassword: invalid.has("confirmPassword")
          ? t("validation.confirmPassword")
          : undefined,
      }),
    }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || disabled) return;
    setErrors({});
    setError(undefined);
    const values = parseForm(event.currentTarget);
    if (!values.success) {
      reportClientError("VALIDATION", "auth");
      const invalid = new Set(values.error.issues.map(({ path }) => path[0]));
      const visibleInvalid = [
        ...fields,
        ...(register ? ["acceptedPolicies" as const] : []),
      ].filter((field) => invalid.has(field));
      if (!visibleInvalid.length) {
        if (resetToken && onInvalidReset) return onInvalidReset();
        setError(
          resetToken
            ? ERROR_CODES.INVALID_RESET_TOKEN
            : ERROR_CODES.VALIDATION_ERROR,
        );
        return;
      }
      setErrors(
        Object.fromEntries(
          visibleInvalid.map((field) => [
            field,
            t(
              `validation.${field === "password" && signIn ? "loginPassword" : field}`,
            ),
          ]),
        ),
      );
      if (visibleInvalid[0] === "acceptedPolicies") {
        consentRef.current?.focus();
      } else {
        const firstInput = event.currentTarget.elements.namedItem(
          visibleInvalid[0],
        );
        if (firstInput instanceof HTMLElement) firstInput.focus();
      }
      return;
    }
    setPending(true);
    try {
      const response = await fetchApi(
        path,
        authSuccessSchema,
        jsonPost(
          values.data,
          setupToken ? { "x-setup-token": setupToken } : undefined,
        ),
      );
      if (response.ok) onSuccess();
      else if (
        response.error.code === ERROR_CODES.INVALID_RESET_TOKEN &&
        onInvalidReset
      )
        onInvalidReset();
      else setError(response.error.code);
    } catch {
      setError("NETWORK");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="flex min-w-0 flex-col gap-4">
        {fields.map((field) =>
          field === "password" || field === "confirmPassword" ? (
            <AuthField
              type="password"
              key={field}
              onChange={(event) => edit(field, event.currentTarget.form)}
              name={field}
              label={t(`fields.${field}`)}
              description={
                field === "password" && !signIn && !errors[field]
                  ? t("validation.password")
                  : undefined
              }
              required
              autoComplete={signIn ? "current-password" : "new-password"}
              error={errors[field]}
              disabled={pending || disabled}
            />
          ) : (
            <AuthField
              key={field}
              onChange={(event) => edit(field, event.currentTarget.form)}
              name={field}
              label={t(`fields.${field}`)}
              required
              type={field === "email" ? "email" : "text"}
              autoComplete={field}
              error={errors[field]}
              disabled={pending || disabled}
            />
          ),
        )}
        {register && (
          <PolicyConsent
            checkboxRef={consentRef}
            disabled={pending || disabled}
            error={errors.acceptedPolicies}
            onChange={() => {
              setError(undefined);
              setErrors((previous) => ({
                ...previous,
                acceptedPolicies: undefined,
              }));
            }}
          />
        )}
        {error && <AuthError code={error} />}
        <Button
          type="submit"
          aria-busy={pending}
          disabled={disabled || pending}
        >
          {pending && (
            <IconLoader
              aria-hidden
              size={16}
              className="motion-safe:animate-spin"
            />
          )}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function PolicyConsent({
  checkboxRef,
  disabled,
  error,
  onChange,
}: {
  checkboxRef?: Ref<HTMLButtonElement>;
  disabled: boolean;
  error?: string;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations("Auth");
  const consentId = useId();
  const link = (href: string) => (chunks: React.ReactNode) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-focus underline underline-offset-2"
    >
      {chunks}
    </a>
  );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-start gap-2 text-sm">
        <Checkbox
          ref={checkboxRef}
          id={consentId}
          className="mt-0.5"
          aria-invalid={!!error}
          aria-describedby={error ? `${consentId}-error` : undefined}
          required
          name="acceptedPolicies"
          disabled={disabled}
          onCheckedChange={(checked) => onChange(checked === true)}
        />
        <label htmlFor={consentId}>
          {t.rich("agreement", {
            terms: link("/terms"),
            privacy: link("/privacy"),
          })}
        </label>
      </div>
      {error && (
        <div
          role="alert"
          className="text-xs font-semibold"
          id={`${consentId}-error`}
        >
          {error}
        </div>
      )}
      <p className="m-0 text-muted-foreground text-xs">
        {t.rich("youtubeAgreement", {
          terms: link("https://www.youtube.com/t/terms"),
        })}
      </p>
    </div>
  );
}
