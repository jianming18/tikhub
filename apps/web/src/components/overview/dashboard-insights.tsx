"use client";

import { IconLink, IconUpload, IconVideo } from "@tabler/icons-react";
import { accountListSchema, type OverviewData } from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { SectionCard } from "@/components/shadcn/sections";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { ServiceSummary } from "./dashboard-panels";
import { InsightState } from "./insight-ui";

export function DashboardInsights({
  data,
  summary,
}: {
  data?: OverviewData;
  summary: ReactNode;
}) {
  const t = useTranslations("Insights");
  const accounts = useWorkspaceQuery("/api/accounts", accountListSchema);
  const items = accounts.data ?? [];

  return (
    <>
      {accounts.data && items.length === 0 && (
        <SectionCard
          title={t("onboardingTitle")}
          description={t("onboardingDescription")}
        >
          <div className="grid grid-cols-3 gap-4">
            {(
              [
                ["/accounts", "connectAccount", IconLink],
                ["/media", "manageMedia", IconVideo],
                ["/publish", "publishVideo", IconUpload],
              ] as const
            ).map(([href, label, Icon], index) => (
              <Link
                className="font-semibold text-focus underline-offset-2 hover:underline text-sm"
                key={href}
                href={href}
              >
                <span className="gap-2 flex min-w-0 items-center">
                  <Icon size={18} aria-hidden />
                  {index + 1}. {t(label)}
                </span>
              </Link>
            ))}
          </div>
        </SectionCard>
      )}
      <div className="gap-4 flex min-w-0 flex-col">
        {data && (
          <div className="flex min-w-0 items-center">
            <ServiceSummary data={data} />
          </div>
        )}
        <InsightState {...accounts} />
        {summary}
      </div>
    </>
  );
}
