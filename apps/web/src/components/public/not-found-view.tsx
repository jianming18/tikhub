"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { RecoveryPanel } from "@/components/layout/recovery-panel";
import { Button } from "@/components/shadcn/button";

export default function NotFound() {
  const t = useTranslations("ErrorPages");
  return (
    <RecoveryPanel
      code="404"
      title={t("notFoundTitle")}
      description={t("notFoundDescription")}
    >
      <Button asChild>
        <Link href="/">{t("backHome")}</Link>
      </Button>
      <Button variant="outline" asChild>
        <Link href="/overview">{t("openWorkspace")}</Link>
      </Button>
    </RecoveryPanel>
  );
}
