"use client";

import {
  ERROR_CODES,
  loginSchema,
  passwordResetRequestSchema,
  passwordResetSchema,
  registrationSchema,
} from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import { extractResetToken } from "@/lib/reset-token";
import { AuthForm } from "./auth-form";
import { AuthError, AuthHeading } from "./auth-messages";
import { AuthGate, useAuthPreview } from "./auth-preview";

function LoginContent({ loginTarget }: { loginTarget?: string }) {
  const t = useTranslations("Auth");
  const { flags, saving } = useAuthPreview();
  if (!flags) return null;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!flags.initialized ? (
        <AuthError code={ERROR_CODES.SYSTEM_NOT_INITIALIZED} />
      ) : (
        <>
          <AuthForm
            schema={loginSchema}
            fields={["email", "password"]}
            path="/api/auth/sign-in/email"
            submitLabel={t("signIn")}
            disabled={saving}
            onSuccess={() =>
              window.location.replace(loginTarget ?? "/overview")
            }
          />
          <div className="flex min-w-0 items-center flex-wrap gap-3 justify-between">
            {flags.smtpEnabled ? (
              <Link
                href="/forgot-password"
                className="text-focus underline underline-offset-2 text-sm"
              >
                {t("forgotLink")}
              </Link>
            ) : (
              <p className="m-0 text-muted-foreground text-sm">
                {t("smtpDisabledHint")}
              </p>
            )}
            {flags.registrationEnabled && (
              <Link
                href="/register"
                className="text-focus underline underline-offset-2 text-sm"
              >
                {t("registerLink")}
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function RegisterContent() {
  const t = useTranslations("Auth");
  const { flags, enabled, saving } = useAuthPreview();
  const [created, setCreated] = useState(false);
  if (!flags) return null;
  if (created)
    return (
      <div role="status" className="text-sm text-muted-foreground">
        {t(
          flags.smtpEnabled
            ? enabled
              ? "registeredWithSmtp"
              : "verifyAfterRegistration"
            : "registered",
        )}
      </div>
    );
  if (!flags.initialized)
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <AuthError code={ERROR_CODES.SYSTEM_NOT_INITIALIZED} />
      </div>
    );
  if (!flags.registrationEnabled)
    return <AuthError code={ERROR_CODES.REGISTRATION_DISABLED} />;
  return (
    <>
      {flags.smtpEnabled && (
        <p className="m-0 text-muted-foreground text-sm">
          {t(enabled ? "registrationSmtpHint" : "realRegistrationSmtpHint")}
        </p>
      )}
      <AuthForm
        schema={registrationSchema}
        fields={["email", "name", "password", "confirmPassword"]}
        path="/api/auth/sign-up/email"
        submitLabel={t("register")}
        disabled={saving}
        onSuccess={() => setCreated(true)}
      />
    </>
  );
}

function ForgotContent() {
  const t = useTranslations("Auth");
  const { flags, enabled, saving } = useAuthPreview();
  const [sent, setSent] = useState(false);
  const [complete, setComplete] = useState(false);
  const [token, setToken] = useState<string | null | undefined>();
  const [invalid, setInvalid] = useState(false);
  const readLink = useRef(false);

  useEffect(() => {
    if (readLink.current) return;
    readLink.current = true;
    const url = new URL(window.location.href);
    const linkError = url.searchParams.has("error");
    url.searchParams.delete("error");
    const { token, cleanAddress } = extractResetToken(url.href);
    if (token !== null || linkError) {
      window.history.replaceState(window.history.state, "", cleanAddress);
    }
    setInvalid(linkError || token === "");
    setToken(token);
  }, []);

  if (token === undefined)
    return (
      <div
        role="status"
        aria-label={t("loading")}
        className="flex min-w-0 flex-col gap-4"
      >
        <Skeleton className="h-[36px]" />
        <Skeleton className="h-[40px]" />
      </div>
    );
  if (invalid)
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <AuthError code={ERROR_CODES.INVALID_RESET_TOKEN} />
        {flags?.smtpEnabled && (
          <Button
            onClick={() => {
              setToken(null);
              setInvalid(false);
            }}
          >
            {t("requestAnother")}
          </Button>
        )}
      </div>
    );
  if (complete)
    return (
      <div role="status" className="text-sm text-muted-foreground">
        {t("passwordReset")}
      </div>
    );
  if (token) {
    return (
      <>
        <p className="m-0 text-muted-foreground text-sm">
          {t("newPasswordHint")}
        </p>
        <AuthForm
          key="/api/auth/reset-password"
          schema={passwordResetSchema}
          fields={["password", "confirmPassword"]}
          path="/api/auth/reset-password"
          submitLabel={t("savePassword")}
          resetToken={token}
          disabled={saving}
          onInvalidReset={() => setInvalid(true)}
          onSuccess={() => setComplete(true)}
        />
      </>
    );
  }
  if (!flags) return null;
  if (!flags.smtpEnabled)
    return <AuthError code={ERROR_CODES.EMAIL_SERVICE_DISABLED} />;
  if (sent)
    return (
      <div role="status" className="text-sm text-muted-foreground">
        {t(enabled ? "resetRequested" : "realResetRequested")}
      </div>
    );
  return (
    <>
      <p className="m-0 text-muted-foreground text-sm">
        {t("pages.forgot.description")}
      </p>
      <AuthForm
        schema={passwordResetRequestSchema}
        fields={["email"]}
        path="/api/auth/request-password-reset"
        submitLabel={t("sendReset")}
        disabled={saving}
        onSuccess={() => setSent(true)}
      />
    </>
  );
}

export function AuthAccessPage({
  page,
  loginTarget,
}: {
  loginTarget?: string;
  page: "login" | "register" | "forgot";
}) {
  const t = useTranslations("Auth");
  const Content = {
    login: LoginContent,
    register: RegisterContent,
    forgot: ForgotContent,
  }[page];
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AuthHeading page={page} />
      <AuthGate page={page}>
        <Content loginTarget={loginTarget} />
      </AuthGate>
      {page !== "login" && (
        <Link
          href="/login"
          className="text-focus underline underline-offset-2 text-sm"
        >
          {t("backToLogin")}
        </Link>
      )}
    </div>
  );
}
