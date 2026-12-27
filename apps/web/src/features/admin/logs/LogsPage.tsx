"use client";

import { IconRefresh } from "@tabler/icons-react";
import {
  type AdminLogItem,
  type AdminLogKind,
  adminAlertTypeSchema,
  adminLogKindSchema,
  adminLogLevelSchema,
  adminLogsExportQuerySchema,
  adminLogsQuerySchema,
  adminLogsResultSchema,
  redisAlertSubjectSchema,
  shiftDay,
  utcDay,
} from "@tikhub/shared";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import type { z } from "zod";
import { useAuditSummary } from "@/components/admin/admin-audit";
import {
  useAdminDetailFocus,
  useAdminSearch,
} from "@/components/admin/admin-ui";
import { useAuditTarget } from "@/components/admin/audit-target";
import { useJobError } from "@/components/admin/job-details";
import { Button } from "@/components/shadcn/button";
import { DateRangePickerField } from "@/components/shadcn/date-time-picker";
import { InputField, SelectField } from "@/components/shadcn/editor-fields";
import { Skeleton } from "@/components/shadcn/skeleton";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { ReportExport } from "@/components/workspace/report-export";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { LogDetail } from "@/features/admin/logs/LogDetail";
import { formatMetric } from "@/lib/overview-format";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { updateSearch } from "@/lib/workspace-search";

type LogLevel = z.output<typeof adminLogLevelSchema>;
type Dates = [string | null, string | null];

const PAGE_SIZE = 20;

function activeLevelFromParams(params: URLSearchParams): LogLevel {
  const parsed = adminLogLevelSchema.safeParse(params.get("level"));
  return parsed.success ? parsed.data : "all";
}

function activeKindFromParams(params: URLSearchParams): AdminLogKind {
  const parsed = adminLogKindSchema.safeParse(params.get("kind"));
  return parsed.success ? parsed.data : "all";
}

export function AdminLogCenter({
  revision,
}: {
  revision: number;
  onChange?: () => void;
}) {
  const labels = useTranslations("AdminInsights");
  const m = useTranslations("AdminInsights.monitor");
  const business = useTranslations("Business");
  const locale = useLocale();
  const params = useSearchParams();
  const level = activeLevelFromParams(params);
  const kind = activeKindFromParams(params);
  const initialQ = params.get("q") ?? params.get("jobId") ?? "";
  const [page, setPage] = useState(1);
  const [localRefresh, setLocalRefresh] = useState(0);
  const [selected, setSelected] = useState<AdminLogItem>();
  const [prevLevel, setPrevLevel] = useState<LogLevel>(level);
  const [prevKind, setPrevKind] = useState<AdminLogKind>(kind);
  const [dates, setDates] = useState<Dates>([null, null]);
  const [search, setSearch] = useState(initialQ);
  const [prevInitialQ, setPrevInitialQ] = useState(initialQ);
  const q = useAdminSearch(search);

  if (prevInitialQ !== initialQ) {
    setPrevInitialQ(initialQ);
    setSearch(initialQ);
    setPage(1);
  }

  if (prevLevel !== level) {
    setPrevLevel(level);
    setPage(1);
  }

  if (prevKind !== kind) {
    setPrevKind(kind);
    setPage(1);
  }

  const queryParams = new URLSearchParams({
    level,
    kind,
    page: String(page),
    pageSize: String(PAGE_SIZE),
  });
  const exportParams = new URLSearchParams({ level, kind });
  if (dates[0]) {
    queryParams.set("from", dates[0]);
    exportParams.set("from", dates[0]);
  }
  if (dates[1]) {
    const to = shiftDay(dates[1], 1);
    queryParams.set("to", to);
    exportParams.set("to", to);
  }
  if (q) {
    queryParams.set("q", q);
    exportParams.set("q", q);
  }
  const partialDates = !!dates[0] && !dates[1];
  const validQuery = adminLogsQuerySchema.safeParse(
    Object.fromEntries(queryParams),
  ).success;
  const validExport = adminLogsExportQuerySchema.safeParse(
    Object.fromEntries(exportParams),
  ).success;
  const today = utcDay();
  const quickRanges = [
    { key: "1d", range: [today, today] as Dates },
    { key: "7d", range: [shiftDay(today, -6), today] as Dates },
    { key: "30d", range: [shiftDay(today, -29), today] as Dates },
  ] as const;

  const query = useWorkspaceQuery(
    validQuery ? `/api/admin/ops/logs?${queryParams}` : null,
    adminLogsResultSchema,
    revision + localRefresh,
  );

  useAdminDetailFocus(!!selected);

  const data = query.data;
  const pagination = data?.pagination;
  const start =
    pagination && pagination.total > 0
      ? (pagination.page - 1) * pagination.pageSize + 1
      : 0;
  const end =
    pagination && pagination.total > 0
      ? Math.min(pagination.page * pagination.pageSize, pagination.total)
      : 0;
  const hasStreamFilter = !!(
    dates[0] ||
    dates[1] ||
    search.trim() ||
    kind !== "all"
  );

  function switchLevel(next: LogLevel) {
    if (next === level) return;
    updateSearch(
      {
        level: next === "all" ? null : next,
        jobId: null,
      },
      "push",
    );
  }

  function switchKind(next: string | null) {
    const parsed = adminLogKindSchema.safeParse(next);
    const value: AdminLogKind = parsed.success ? parsed.data : "all";
    if (value === kind) return;
    updateSearch({ kind: value === "all" ? null : value }, "push");
  }

  function clearStreamFilters() {
    setDates([null, null]);
    setSearch("");
    setPage(1);
    if (params.get("q") || params.get("jobId") || params.get("kind")) {
      updateSearch({ q: null, jobId: null, kind: null });
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 rounded-panel border border-solid border-border bg-panel p-[var(--panel-padding)] shadow-panel"
        aria-busy={query.loading}
      >
        <fieldset
          className="m-0 grid min-w-0 grid-cols-4 gap-1 rounded-full border border-solid border-border bg-muted p-1 max-[42em]:grid-cols-2"
          aria-label={labels("logType")}
        >
          {adminLogLevelSchema.options.map((option) => {
            const count = data?.counts[option];
            return (
              <button
                key={option}
                type="button"
                className="inline-flex min-h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-solid border-transparent bg-transparent px-3 py-1 text-xs font-medium text-muted-foreground hover:not-[[aria-pressed=true]]:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus aria-[pressed=true]:border-border aria-[pressed=true]:bg-panel aria-[pressed=true]:font-semibold aria-[pressed=true]:text-foreground aria-[pressed=true]:shadow-panel"
                aria-pressed={level === option}
                onClick={() => switchLevel(option)}
              >
                <span>{m(`levels.${option}`)}</span>
                <span
                  className="rounded-full bg-selected px-1.5 text-xs leading-[1.125rem] tabular-nums text-foreground"
                  title={
                    count !== undefined
                      ? formatMetric(count, locale)
                      : undefined
                  }
                >
                  {count !== undefined
                    ? formatMetric(count, locale, true)
                    : "—"}
                </span>
              </button>
            );
          })}
        </fieldset>

        <div className="flex flex-wrap items-end gap-2.5">
          <div className="w-36 shrink-0">
            <SelectField
              aria-label={m("kindFilter")}
              value={kind}
              onChange={switchKind}
              options={adminLogKindSchema.options.map((value) => ({
                value,
                label: m(`kinds.${value}`),
              }))}
            />
          </div>
          <div className="min-w-[16rem] flex-1 max-w-md">
            <InputField
              aria-label={m("searchPlaceholder")}
              placeholder={m("searchPlaceholder")}
              maxLength={120}
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
            />
          </div>
          <div className="min-w-[15rem]">
            <DateRangePickerField
              clearLabel={business("clear")}
              ariaLabel={m("dates")}
              placeholder={m("dateHint")}
              value={dates}
              onChange={(next) => {
                setDates(next);
                setPage(1);
              }}
            />
          </div>
          <div className="flex items-center gap-1.5">
            {quickRanges.map(({ key, range }) => {
              const active = dates[0] === range[0] && dates[1] === range[1];
              return (
                <Button
                  key={key}
                  size="sm"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  onClick={() => {
                    setDates(range);
                    setPage(1);
                  }}
                >
                  {m(`quickRanges.${key}`)}
                </Button>
              );
            })}
          </div>
          {hasStreamFilter && (
            <Button size="sm" variant="outline" onClick={clearStreamFilters}>
              {m("clear")}
            </Button>
          )}
        </div>

        {!validQuery && (
          <div className="m-0 text-sm text-muted-foreground" role="status">
            {m(partialDates ? "end" : "invalid")}
          </div>
        )}

        <div className="relative min-h-[16rem] flex-1">
          <div className="absolute inset-0 flex flex-col overflow-auto rounded-[0.625rem] border border-solid border-border bg-panel [scrollbar-width:thin]">
            {!data && query.loading ? (
              <div className="flex min-w-0 flex-col gap-2 p-3">
                <Skeleton style={{ height: 22 }} />
                <Skeleton style={{ height: 22 }} />
                <Skeleton style={{ height: 22 }} />
                <Skeleton style={{ height: 22 }} />
              </div>
            ) : query.error && !data ? (
              <div className="flex flex-1 items-center justify-center px-4 py-10 text-sm text-muted-foreground">
                <div className="w-full max-w-md">
                  <BusinessError error={query.error} />
                </div>
              </div>
            ) : !data || data.items.length === 0 ? (
              <div className="flex flex-1 items-center justify-center px-4 py-10 text-center text-sm text-muted-foreground">
                {m("emptyStream")}
              </div>
            ) : (
              <ul className="m-0 list-none py-1.5 font-mono text-[0.8125rem] leading-normal tabular-nums">
                {data.items.map((item) => (
                  <li key={`${item.kind}:${item.id}`}>
                    <LogStreamRow item={item} onSelect={setSelected} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs tabular-nums text-muted-foreground">
          <span>
            {pagination
              ? m("streamRange", {
                  start,
                  end,
                  total: pagination.total,
                })
              : "—"}
          </span>
          <div className="flex min-w-0 items-center flex-wrap gap-2">
            {validExport &&
              !partialDates &&
              !query.loading &&
              !!data?.items.length && (
                <ReportExport
                  key={exportParams.toString()}
                  size="sm"
                  url={`/api/admin/ops/logs/export?${exportParams}`}
                  label={m("exportLogs")}
                />
              )}
            <Button
              size="sm"
              variant="outline"
              aria-busy={query.loading}
              disabled={!!query.loading}
              onClick={() => setLocalRefresh((n) => n + 1)}
            >
              <IconRefresh size={14} />
              {m("refresh")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!pagination || pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {m("newer")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!pagination || pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              {m("older")}
            </Button>
          </div>
        </div>
      </section>

      <OverlayPanel
        sheet
        closeLabel={business("close")}
        open={!!selected}
        onClose={() => setSelected(undefined)}
        title={m("detailTitle")}
      >
        {selected && <LogDetail item={selected} />}
      </OverlayPanel>
    </div>
  );
}

function LogStreamRow({
  item,
  onSelect,
}: {
  item: AdminLogItem;
  onSelect: (item: AdminLogItem) => void;
}) {
  const t = useTranslations("AdminInsights");
  const m = useTranslations("AdminInsights.monitor");
  const ops = useTranslations("Admin.Ops");
  const business = useTranslations("Business");
  const redisTargets = useTranslations("AdminInsights.redisTargets");
  const locale = useLocale();
  const auditTarget = useAuditTarget();
  const auditSummary = useAuditSummary();
  const jobError = useJobError();

  const stamp = item.timestamp.slice(0, 19).replace("T", " ");
  const badge = m(`levels.${item.level}`);
  const source = m(`kinds.${item.kind}`);
  let line = "";

  if (item.kind === "job") {
    line = [
      ops(`types.${item.label}`),
      ops("attempts", {
        attempts: item.summary.attempts,
        max: item.summary.maxAttempts,
      }),
      item.summary.lastError ? jobError(item.summary) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (item.kind === "alert") {
    const key = redisAlertSubjectSchema.safeParse(item.target);
    const targetText =
      item.label === adminAlertTypeSchema.enum.redis_unavailable && key.success
        ? redisTargets(key.data)
        : item.target;
    const metricValue = formatMetric(item.summary.observedValue, locale);
    line = `${t(`alertTypes.${item.label}`)} · ${targetText} · ${metricValue}`;
  } else if (item.kind === "platform") {
    const targetText = m.has(`platformEndpoints.${item.target}`)
      ? m(`platformEndpoints.${item.target}`)
      : item.target;
    line = [
      business(`platforms.${item.platform}`),
      m(`platformLabels.${item.label}`),
      targetText,
      item.summary,
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (item.kind === "web") {
    const labelText = m.has(`webLabels.${item.label}`)
      ? m(`webLabels.${item.label}`)
      : business.has(`errors.${item.label}`)
        ? business(`errors.${item.label}`)
        : item.label;
    const targetText = m.has(`webPages.${item.target}`)
      ? m(`webPages.${item.target}`)
      : item.target;
    line = [labelText, targetText, item.summary].filter(Boolean).join(" · ");
  } else {
    const target = auditTarget(item.summary.targetType, item.summary.targetId);
    const summaryText = auditSummary(item.summary);
    const parts = [
      t(`actions.${item.label}`),
      target.setting ?? target.type,
      summaryText,
    ].filter(Boolean);
    line = parts.join(" · ");
  }

  return (
    <button
      type="button"
      className="grid w-full cursor-pointer grid-cols-[11.5rem_4.5rem_4.5rem_minmax(0,1fr)] items-baseline gap-3 border-0 bg-transparent px-3.5 py-1.5 text-start font-[inherit] text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
      onClick={() => onSelect(item)}
    >
      <span className="whitespace-nowrap text-muted-foreground">{stamp}</span>
      <span className="whitespace-nowrap font-semibold tracking-[0.02em]">
        {badge}
      </span>
      <span className="whitespace-nowrap text-muted-foreground">{source}</span>
      <span className="min-w-0 truncate">{line}</span>
    </button>
  );
}
