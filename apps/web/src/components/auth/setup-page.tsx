"use client";

import { IconCheck, IconX } from "@tabler/icons-react";
import {
  ERROR_CODES,
  type ErrorCode,
  preflightSchema,
  setupAdminSchema,
} from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import { fetchApi } from "@/lib/api-fetch";
import { AuthField, AuthForm } from "./auth-form";
import { AuthError, AuthHeading } from "./auth-messages";
import { AuthGate, useAuthPreview } from "./auth-preview";

const checks = [
  "postgres",
  "environment",
  "migrations",
  "defaultTier",
  "caddy",
] as const;
type Checks = z.infer<typeof preflightSchema>;
type CheckResult = { data: Checks } | { error: ErrorCode | "NETWORK" };

export function SetupPage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <AuthHeading page="setup" />
      <AuthGate>
        <SetupContent />
      </AuthGate>
    </div>
  );
}

function SetupContent() {
  const t = useTranslations("Auth");
  const { flags, saving } = useAuthPreview();
  const tokenInput = useRef<HTMLInputElement>(null);
  const [token, setToken] = useState("");
  const [step, setStep] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [preflight, setPreflight] = useState<{
    attempt: number;
    result: CheckResult;
  }>();

  const canCheck = flags?.initialized === false;
  useEffect(() => {
    if (!canCheck || !token) return;
    const controller = new AbortController();
    async function check(setupToken: string) {
      try {
        const response = await fetchApi(
          "/api/setup/preflight",
          preflightSchema,
          {
            signal: controller.signal,
            headers: { "x-setup-token": setupToken },
          },
        );
        if (!controller.signal.aborted) {
          setPreflight({
            attempt,
            result: response.ok
              ? { data: response.data }
              : { error: response.error.code },
          });
        }
      } catch {
        if (!controller.signal.aborted)
          setPreflight({ attempt, result: { error: "NETWORK" } });
      }
    }
    void check(token);
    return () => controller.abort();
  }, [canCheck, token, attempt]);

  const result = preflight?.attempt === attempt ? preflight.result : undefined;
  const invalidToken =
    result &&
    "error" in result &&
    result.error === ERROR_CODES.INVALID_SETUP_TOKEN;
  useEffect(() => {
    if (invalidToken) tokenInput.current?.focus();
  }, [invalidToken]);
  const ready =
    result &&
    "data" in result &&
    result.data.postgres &&
    result.data.environment &&
    result.data.migrations &&
    result.data.defaultTier !== false;
  if (flags?.initialized)
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <AuthError code={ERROR_CODES.ADMIN_ALREADY_INITIALIZED} />
        <Link href="/login" className="text-focus underline underline-offset-2">
          {t("backToLogin")}
        </Link>
      </div>
    );
  return (
    <div className="grid gap-5">
      <ol className="m-0 grid list-none grid-cols-3 gap-2 p-0">
        {(["preflight", "admin", "done"] as const).map((key, index) => (
          <li key={key} aria-current={step === index ? "step" : undefined}>
            <Button
              className="w-full whitespace-normal disabled:opacity-100"
              variant={index === step ? "outline" : "ghost"}
              disabled={index !== 0 || step !== 1}
              onClick={() => setStep(0)}
            >
              {index < step ? <IconCheck size={16} /> : index + 1}{" "}
              {t(`setup.${key}`)}
            </Button>
          </li>
        ))}
      </ol>
      {step === 0 ? (
        !token || invalidToken ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const value = String(
                new FormData(event.currentTarget).get("token") ?? "",
              ).trim();
              if (value) {
                setToken(value);
                setAttempt((current) => current + 1);
              }
            }}
          >
            <div className="flex min-w-0 flex-col gap-4">
              <AuthField
                type="password"
                ref={tokenInput}
                name="token"
                autoComplete="off"
                required
                label={t("setup.token")}
                description={t("setup.hint")}
                error={
                  invalidToken ? t("errors.INVALID_SETUP_TOKEN") : undefined
                }
              />
              <Button type="submit" disabled={saving}>
                {t("setup.check")}
              </Button>
            </div>
          </form>
        ) : !result ? (
          <div
            role="status"
            aria-label={t("loading")}
            className="flex min-w-0 flex-col gap-4"
          >
            <Skeleton className="h-[26px]" />
            <Skeleton className="h-[26px]" />
            <Skeleton className="h-[26px]" />
          </div>
        ) : "error" in result ? (
          <AuthError code={result.error} />
        ) : (
          <div className="flex min-w-0 flex-col gap-4">
            {checks
              .filter((key) => result.data[key] !== undefined)
              .map((key) => (
                <div
                  key={key}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 tabular-nums"
                >
                  <span
                    aria-hidden="true"
                    className="inline-flex shrink-0 items-center justify-center rounded-control bg-muted text-foreground size-[28px]"
                  >
                    {result.data[key] ? (
                      <IconCheck size={17} />
                    ) : (
                      <IconX size={17} />
                    )}
                  </span>
                  <p className="m-0 text-sm">{t(`setup.checks.${key}`)}</p>
                  <p className="m-0 text-muted-foreground text-xs">
                    {key === "caddy" && result.data.caddyStatus
                      ? t(`setup.caddyStatus.${result.data.caddyStatus}`)
                      : t(result.data[key] ? "setup.passed" : "setup.failed")}
                    {key === "postgres" && result.data.postgresLatencyMs != null
                      ? ` · ${t("setup.latency", { ms: result.data.postgresLatencyMs })}`
                      : null}
                  </p>
                </div>
              ))}
            <div className="flex min-w-0 items-center flex-wrap gap-4 [&>button]:flex-1">
              {!ready && (
                <Button
                  onClick={() => setAttempt((value) => value + 1)}
                  variant="outline"
                >
                  {t("retry")}
                </Button>
              )}
              <Button disabled={!ready || saving} onClick={() => setStep(1)}>
                {t("setup.continue")}
              </Button>
            </div>
          </div>
        )
      ) : step === 1 ? (
        <AuthForm
          schema={setupAdminSchema}
          fields={["email", "name", "password", "confirmPassword"]}
          path="/api/setup/admin"
          submitLabel={t("setup.create")}
          setupToken={token}
          disabled={saving || !ready}
          onSuccess={() => {
            setToken("");
            setPreflight(undefined);
            setStep(2);
          }}
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          <p role="status" className="m-0">
            {t("setup.complete")}
          </p>
          <Button asChild>
            <Link href="/overview">{t("setup.enter")}</Link>
          </Button>
          <Link
            href="/login"
            className="text-focus underline underline-offset-2"
          >
            {t("backToLogin")}
          </Link>
        </div>
      )}
    </div>
  );
}
