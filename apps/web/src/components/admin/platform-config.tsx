"use client";

import type { AdminSettings, Platform } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Badge } from "@/components/shadcn/badge";
import { PlatformBadge } from "@/components/workspace/workspace-ui";

type PlatformConfig = AdminSettings["platforms"][Platform];

function isPlatformConfigured(config: PlatformConfig) {
  return Boolean(config.clientId && config.hasSecret);
}

function PlatformConfigBadge({ config }: { config?: PlatformConfig }) {
  const t = useTranslations("AdminInsights.dashboard");
  if (!config) return <Badge>—</Badge>;
  const ready = isPlatformConfigured(config);
  return <Badge>{t(ready ? "configured" : "unconfigured")}</Badge>;
}

export function PlatformConfigHeading({
  platform,
  config,
  extra,
}: {
  platform: Platform;
  config?: PlatformConfig;
  extra?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center flex-wrap justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <PlatformBadge platform={platform} />
        {extra}
      </div>
      <PlatformConfigBadge config={config} />
    </div>
  );
}
