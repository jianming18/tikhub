"use client";

import {
  type AdminStorageNode,
  r2Allocation,
  r2Limits,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/shadcn/badge";
import { TableCell } from "@/components/shadcn/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/shadcn/tooltip";
import { QuotaProgress } from "@/components/workspace/quota-progress";
import { formatR2Bytes } from "@/lib/overview-format";

const nodeStatuses = storageNodeStatusSchema.enum;

export function nodeUsageMetrics(node: AdminStorageNode) {
  const capacityLimitBytes = Math.min(
    node.capacityLimitBytes || r2Limits.bytes,
    r2Limits.bytes,
  );
  const amount =
    Math.max(node.usedBytes, node.objectBytes ?? 0) + node.reservedBytes;
  const known = node.objectBytes !== null;
  const ratio =
    known && capacityLimitBytes > 0 ? amount / capacityLimitBytes : null;
  const percent =
    capacityLimitBytes > 0 ? (100 * amount) / capacityLimitBytes : 0;
  const clampedPercent = Math.min(100, Math.max(0, percent));
  const warn =
    amount >= capacityLimitBytes * 0.8 ||
    (node.classA ?? 0) >= r2Limits.a * 0.8 ||
    (node.classB ?? 0) >= r2Limits.b * 0.8;
  const full =
    percent >= 100 ||
    (node.classA ?? 0) >= r2Limits.a - r2Limits.margin ||
    (node.classB ?? 0) >= r2Limits.b - r2Limits.margin;
  const { available, pauseReason } = r2Allocation(node);
  const activePause = node.pauseReason ?? pauseReason;
  const missingSecret = !node.hasCredentials || !node.hasAnalyticsToken;
  return {
    capacityLimitBytes,
    amount,
    known,
    ratio,
    clampedPercent,
    warn,
    full,
    available,
    activePause,
    missingSecret,
  };
}

export function NodeUsage({
  node,
  locale,
  metrics,
}: {
  node: AdminStorageNode;
  locale: string;
  metrics?: ReturnType<typeof nodeUsageMetrics>;
}) {
  const t = useTranslations("Admin.Storage");
  const format = useFormatter();
  const admin = useTranslations("Admin");
  const { usedBytes } = node;
  const {
    capacityLimitBytes,
    amount,
    known,
    ratio: usageRatio,
    warn,
    full,
    available,
    activePause,
    missingSecret,
  } = metrics ?? nodeUsageMetrics(node);
  const ratio = (n: number | null, max: number) =>
    n === null ? "—" : format.number(n / max, "percent");
  const date = (v: string | null) =>
    v ? v.replace("T", " ").slice(0, 16) : "—";
  const usedLabel = known ? formatR2Bytes(amount, locale) : "—";
  const limitLabel = capacityLimitBytes
    ? formatR2Bytes(capacityLimitBytes, locale)
    : t("unlimited");
  const percentLabel =
    usageRatio === null ? "—" : format.number(usageRatio, "percent");
  const usageSummary = `${usedLabel} / ${limitLabel} · ${percentLabel}`;
  return (
    <>
      <TableCell className="min-w-0">
        <Badge>
          {full && <span aria-hidden>!</span>}
          {t(`nodeStatuses.${node.status}`)}
        </Badge>
        {node.status === nodeStatuses.disabled ? null : activePause ? (
          <div className="mt-1.5 text-xs leading-snug text-muted-foreground">
            {t(`pauseReasons.${activePause}`)}
          </div>
        ) : warn ? (
          <div className="mt-1.5 text-xs leading-snug text-muted-foreground">
            {t("warning")}
          </div>
        ) : null}
        {missingSecret && (
          <div className="mt-1.5 text-xs leading-snug text-muted-foreground">
            {admin("secretMissing")}
          </div>
        )}
      </TableCell>
      <TableCell className="min-w-0">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="flex w-full max-w-56 min-w-0 cursor-default flex-col gap-1.5 rounded-control border-0 bg-transparent p-0 text-start text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="m-0 text-sm tabular-nums">{usageSummary}</span>
              {node.fresh && capacityLimitBytes > 0 && (
                <QuotaProgress
                  compact
                  used={amount}
                  limit={capacityLimitBytes}
                  label={usageSummary}
                  value={usageSummary}
                />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent className="space-y-1 text-xs leading-relaxed">
            <div>
              {t("reserved", {
                local: formatR2Bytes(usedBytes, locale),
                value: formatR2Bytes(node.reservedBytes, locale),
              })}
            </div>
            <div>
              {t("cloud", {
                value:
                  node.objectBytes === null
                    ? "—"
                    : formatR2Bytes(node.objectBytes, locale),
                time: date(node.sampleAt),
              })}
            </div>
            {node.status === nodeStatuses.active && (
              <div>
                {t("balance", {
                  value: formatR2Bytes(available, locale, true),
                })}
              </div>
            )}
            {node.lastSuccessAt && (
              <div>{t("lastSuccess", { time: date(node.lastSuccessAt) })}</div>
            )}
            {node.nextSyncAt && node.status !== nodeStatuses.disabled && (
              <div>{t("next", { time: date(node.nextSyncAt) })}</div>
            )}
          </TooltipContent>
        </Tooltip>
      </TableCell>
      <TableCell className="min-w-0">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="cursor-default rounded-control border-0 bg-transparent p-0 text-start text-sm text-foreground tabular-nums whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              A {ratio(node.classA, r2Limits.a)} · B{" "}
              {ratio(node.classB, r2Limits.b)}
            </button>
          </TooltipTrigger>
          <TooltipContent className="space-y-1 text-xs leading-relaxed">
            <div>
              {t("estimate", {
                a: node.classA ?? "—",
                b: node.classB ?? "—",
              })}
            </div>
            <div>
              {t("operations", {
                a: node.classA ?? "—",
                b: node.classB ?? "—",
                time: date(node.operationsAt),
              })}
            </div>
          </TooltipContent>
        </Tooltip>
      </TableCell>
    </>
  );
}
