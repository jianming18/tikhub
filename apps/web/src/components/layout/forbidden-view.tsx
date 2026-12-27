"use client";

import { ERROR_CODES } from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { RecoveryPanel } from "@/components/layout/recovery-panel";
import { Button } from "@/components/shadcn/button";

export function ForbiddenView() {
  const t = useTranslations("Forbidden");
  return (
    <RecoveryPanel
      code={`403 ${ERROR_CODES.FORBIDDEN}`}
      title={t("title")}
      description={t("description")}
    >
      <Button asChild>
        <Link href="/overview">{t("back")}</Link>
      </Button>
    </RecoveryPanel>
  );
}
