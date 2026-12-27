"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect } from "react";
import { RecoveryPanel } from "@/components/layout/recovery-panel";
import { Button } from "@/components/shadcn/button";
import { reportClientError } from "@/lib/client-errors";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("ErrorPages");
  useEffect(() => {
    void error;
    reportClientError("CLIENT_ERROR");
  }, [error]);
  return (
    <RecoveryPanel title={t("errorTitle")} description={t("errorDescription")}>
      <Button onClick={reset}>{t("retry")}</Button>
      <Button variant="outline" asChild>
        <Link href="/">{t("backHome")}</Link>
      </Button>
    </RecoveryPanel>
  );
}
