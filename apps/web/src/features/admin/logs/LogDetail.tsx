"use client";

import {
  type AdminLogItem,
  adminAlertTypeSchema,
  alertThresholdKeys,
  incidentCode,
  redisAlertSubjectSchema,
} from "@tikhub/shared";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useAuditSummary } from "@/components/admin/admin-audit";
import { AdminLongText } from "@/components/admin/admin-long-text";
import { AdminAttributes, formatAdminDate } from "@/components/admin/admin-ui";
import { DeliveryState, RecoveryState } from "@/components/admin/alert-event";
import { useAuditTarget } from "@/components/admin/audit-target";
import { useJobError } from "@/components/admin/job-details";
import {
  diagnosticAdvice,
  safeJobDetails,
} from "@/components/admin/service-state";
import { CopyButton } from "@/components/shadcn/admin-fields";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatMetric } from "@/lib/overview-format";

function RelatedLinks({
  links,
}: {
  links: Array<{ href: string; label: string }>;
}) {
  if (links.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 pt-1">
      {links.map((link) => (
        <Link
          key={link.href}
          className="inline-flex items-center gap-2 rounded-control border border-solid border-border bg-panel px-3 py-1.5 text-xs font-medium text-foreground no-underline hover:bg-muted"
          href={link.href}
        >
          {link.label}
        </Link>
      ))}
    </div>
  );
}

export function LogDetail({ item }: { item: AdminLogItem }) {
  const t = useTranslations("AdminInsights");
  const m = useTranslations("AdminInsights.monitor");
  const ops = useTranslations("Admin.Ops");
  const tasks = useTranslations("AdminInsights.tasks");
  const tips = useTranslations("AdminInsights.incidents.tips");
  const business = useTranslations("Business");
  const redisTargets = useTranslations("AdminInsights.redisTargets");
  const locale = useLocale();
  const { zone } = useDisplayDates();
  const auditTarget = useAuditTarget();
  const auditSummary = useAuditSummary();
  const jobError = useJobError();

  if (item.kind === "job") {
    const job = item.summary;
    const links: Array<{ href: string; label: string }> = [];
    if (job.payload.storageNodeId) {
      links.push({
        href: `/admin?tab=storage&nodeId=${encodeURIComponent(job.payload.storageNodeId)}`,
        label: m("openStorage"),
      });
    }
    return (
      <div
        className="flex min-w-0 flex-col gap-3"
        style={{ overflowWrap: "anywhere" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="m-0 text-sm font-semibold">
            {ops(`types.${job.type}`)}
          </div>
          <Badge>{ops(`statuses.${job.status}`)}</Badge>
        </div>
        <AdminAttributes
          rows={[
            [
              ops("columns.job"),
              <AdminLongText
                key="job-id"
                drawer
                label={ops("columns.job")}
                value={job.id}
              />,
            ],
            [m("when"), formatAdminDate(item.timestamp, locale, zone)],
            [ops("columns.runAt"), formatAdminDate(job.runAt, locale, zone)],
            [
              ops("columns.attempts"),
              ops("attempts", {
                attempts: job.attempts,
                max: job.maxAttempts,
              }),
            ],
            [
              tasks("node"),
              job.lockedBy ? (
                <AdminLongText
                  key="node"
                  drawer
                  label={tasks("node")}
                  value={job.lockedBy}
                />
              ) : (
                "—"
              ),
            ],
            ...Object.entries(job.payload).map(
              ([key, id]): [string, ReactNode] => [
                tasks(`ids.${key}`),
                <AdminLongText
                  key={key}
                  drawer
                  label={tasks(`ids.${key}`)}
                  value={id}
                />,
              ],
            ),
          ]}
        />
        <div className="m-0 text-sm font-semibold">{ops("columns.error")}</div>
        <div className="m-0 text-sm" style={{ whiteSpace: "pre-wrap" }}>
          {jobError(job)}
        </div>
        <div className="m-0 text-xs text-muted-foreground">
          {tips(diagnosticAdvice(incidentCode(job.lastError)))}
        </div>
        <div className="m-0 text-xs text-muted-foreground">
          {m("jobStateNote")}
        </div>
        <RelatedLinks links={links} />
        <CopyButton value={safeJobDetails(job)}>
          {({ copied, copy }) => (
            <Button size="sm" variant="outline" onClick={copy}>
              {copied ? t("copiedText") : ops("copySafe")}
            </Button>
          )}
        </CopyButton>
      </div>
    );
  }

  if (item.kind === "alert") {
    const reading = alertThresholdKeys[item.label];
    const key = redisAlertSubjectSchema.safeParse(item.target);
    const targetText =
      item.label === adminAlertTypeSchema.enum.redis_unavailable && key.success
        ? redisTargets(key.data)
        : item.target;
    const links: Array<{ href: string; label: string }> = [];
    if (
      item.label === adminAlertTypeSchema.enum.storage_unhealthy &&
      item.target
    ) {
      links.push({
        href: `/admin?tab=storage&nodeId=${encodeURIComponent(item.target)}`,
        label: m("openStorage"),
      });
    }
    return (
      <div
        className="flex min-w-0 flex-col gap-2"
        style={{ overflowWrap: "anywhere" }}
      >
        <div className="m-0 text-sm font-semibold">
          {t(`alertTypes.${item.label}`)}
        </div>
        <AdminAttributes
          rows={[
            [t("target"), targetText],
            [
              t("triggered"),
              formatAdminDate(item.summary.triggeredAt, locale, zone),
            ],
            [
              m("observed", { metric: t(`thresholds.${reading}`) }),
              formatMetric(item.summary.observedValue, locale),
            ],
            [
              m("threshold"),
              formatMetric(item.summary.threshold[reading] ?? null, locale),
            ],
            [
              t("delivery"),
              <div key="delivery">
                <DeliveryState event={item.summary} />
                {item.summary.sentAt && (
                  <div className="m-0 text-xs">
                    {formatAdminDate(item.summary.sentAt, locale, zone)}
                  </div>
                )}
                {item.summary.lastErrorCode && (
                  <div className="m-0 text-xs">
                    {t.has(`deliveryErrors.${item.summary.lastErrorCode}`)
                      ? t(`deliveryErrors.${item.summary.lastErrorCode}`)
                      : item.summary.lastErrorCode}
                  </div>
                )}
              </div>,
            ],
            [
              t("recovery"),
              <div key="recovery">
                <RecoveryState event={item.summary} />
                {item.summary.resolvedAt && (
                  <div className="m-0 text-xs">
                    {formatAdminDate(item.summary.resolvedAt, locale, zone)}
                  </div>
                )}
              </div>,
            ],
          ]}
        />
        <RelatedLinks links={links} />
      </div>
    );
  }

  if (item.kind === "platform") {
    const isEndpointTarget = m.has(`platformEndpoints.${item.target}`);
    const endpointText = m.has(`platformEndpoints.${item.endpoint}`)
      ? m(`platformEndpoints.${item.endpoint}`)
      : item.endpoint;
    const links: Array<{ href: string; label: string }> = [
      {
        href: "/admin?tab=settings",
        label: m("openPlatformSettings"),
      },
    ];
    return (
      <div
        className="flex min-w-0 flex-col gap-2"
        style={{ overflowWrap: "anywhere" }}
      >
        <div className="m-0 text-sm font-semibold">
          {`${business(`platforms.${item.platform}`)} · ${m(`platformLabels.${item.label}`)}`}
        </div>
        <AdminAttributes
          rows={[
            [m("when"), formatAdminDate(item.timestamp, locale, zone)],
            [m("platformTitle"), business(`platforms.${item.platform}`)],
            [m("platformEndpointTitle"), endpointText],
            [m("platformLabelTitle"), m(`platformLabels.${item.label}`)],
            [
              t("target"),
              isEndpointTarget ? (
                m(`platformEndpoints.${item.target}`)
              ) : (
                <AdminLongText
                  key="platform-target"
                  drawer
                  label={m("targetId")}
                  value={item.target}
                />
              ),
            ],
            [t("summary"), item.summary || "—"],
          ]}
        />
        <RelatedLinks links={links} />
      </div>
    );
  }

  if (item.kind === "web") {
    const labelText = m.has(`webLabels.${item.label}`)
      ? m(`webLabels.${item.label}`)
      : business.has(`errors.${item.label}`)
        ? business(`errors.${item.label}`)
        : item.label;
    const targetText = m.has(`webPages.${item.target}`)
      ? m(`webPages.${item.target}`)
      : item.target;
    return (
      <div
        className="flex min-w-0 flex-col gap-2"
        style={{ overflowWrap: "anywhere" }}
      >
        <div className="m-0 text-sm font-semibold">{labelText}</div>
        <AdminAttributes
          rows={[
            [m("when"), formatAdminDate(item.timestamp, locale, zone)],
            [m("webEventTitle"), labelText],
            [m("webSourceTitle"), targetText],
            [t("summary"), item.summary || "—"],
          ]}
        />
      </div>
    );
  }

  const target = auditTarget(item.summary.targetType, item.summary.targetId);
  const summaryText = auditSummary(item.summary);
  const links: Array<{ href: string; label: string }> = [];
  if (item.summary.targetType === "user" && item.summary.targetId) {
    links.push({
      href: "/admin?tab=users",
      label: m("openUser"),
    });
  } else if (
    item.summary.targetType === "storage_node" &&
    item.summary.targetId
  ) {
    links.push({
      href: `/admin?tab=storage&nodeId=${encodeURIComponent(item.summary.targetId)}`,
      label: m("openStorage"),
    });
  }
  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      style={{ overflowWrap: "anywhere" }}
    >
      <div className="m-0 text-sm font-semibold">
        {t(`actions.${item.label}`)}
      </div>
      <AdminAttributes
        rows={[
          [m("when"), formatAdminDate(item.summary.createdAt, locale, zone)],
          [
            t("actor"),
            <AdminLongText
              key="actor"
              drawer
              label={t("actor")}
              value={item.summary.actorUserId}
            />,
          ],
          [
            t("target"),
            item.summary.targetId ? (
              <AdminLongText
                key="target"
                drawer
                label={m("targetId")}
                value={item.summary.targetId}
                display={`${target.type} · ${target.setting ?? item.summary.targetId}`}
              />
            ) : (
              target.type
            ),
          ],
          [
            t("summary"),
            summaryText ? (
              <AdminLongText
                key="summary"
                drawer
                label={t("summary")}
                value={summaryText}
              />
            ) : (
              "—"
            ),
          ],
        ]}
      />
      <RelatedLinks links={links} />
    </div>
  );
}
