"use client";

import type { ErrorCode } from "@tikhub/shared";
import { useTranslations } from "next-intl";

export function AuthHeading({
  page,
}: {
  page: "login" | "register" | "forgot" | "setup";
}) {
  const t = useTranslations("Auth");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h1 className="m-0 font-bold text-2xl">{t(`pages.${page}.title`)}</h1>
      {page !== "forgot" && (
        <p className="m-0 text-muted-foreground text-sm">
          {t(`pages.${page}.description`)}
        </p>
      )}
    </div>
  );
}

export function AuthError({ code }: { code: ErrorCode | "NETWORK" }) {
  const t = useTranslations("Auth");
  return (
    <div role="alert" className="text-sm text-destructive">
      {code !== "NETWORK" && t.has(`errors.${code}`)
        ? t(`errors.${code}`)
        : t("requestFailed")}
    </div>
  );
}
