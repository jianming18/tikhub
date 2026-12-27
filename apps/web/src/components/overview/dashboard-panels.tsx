"use client";

import { type OverviewData, platformSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";

const platforms = platformSchema.options;

export function ServiceSummary({ data }: { data: OverviewData }) {
  const t = useTranslations("Overview");
  const services = platforms.map((key) => data.dashboard?.services?.[key]);
  const count = services.filter(
    (service) => service?.configured && service.active,
  ).length;
  return (
    <span
      className="inline-flex min-h-[1.88rem] items-center gap-[0.45rem] rounded-[0.4rem] border border-solid border-border bg-muted px-[0.7rem] text-xs before:inline-block before:size-2 before:rounded-full before:bg-muted-foreground before:content-[''] data-[online=true]:border-[color-mix(in_srgb,var(--color-primary)_36%,transparent)] data-[online=true]:bg-[color-mix(in_srgb,var(--color-primary)_14%,var(--color-panel))] data-[online=true]:before:bg-primary"
      data-online={count === platforms.length}
    >
      {t("api")} ·{" "}
      {services.every(Boolean)
        ? t("connected", { count, total: platforms.length })
        : "—"}
    </span>
  );
}
