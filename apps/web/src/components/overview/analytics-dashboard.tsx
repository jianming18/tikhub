"use client";

import {
  type AnalyticsAccount,
  accountListSchema,
  analyticsAccountListSchema,
  insightDatesSchema,
  insightRangeSchema,
  insightWindow,
  platformSchema,
  type SocialAccount,
  shiftDay,
  trendResultSchema,
  userRoleSchema,
  utcDay,
  type VideoSummary,
  videoRankSchema,
  videosResultSchema,
} from "@tikhub/shared";
import { format } from "date-fns";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import type { DateRange } from "react-day-picker";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Calendar } from "@/components/shadcn/calendar";
import { Checkbox } from "@/components/shadcn/checkbox";
import { parseDateOnly } from "@/components/shadcn/date-time-picker";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/shadcn/popover";
import { SegmentedGroup, SegmentedItem } from "@/components/shadcn/radio-group";
import { EmptyState } from "@/components/shadcn/sections";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";
import { Avatar } from "@/components/shadcn/workspace-elements";
import { ChoiceField } from "@/components/shadcn/workspace-fields";
import { ReportExport } from "@/components/workspace/report-export";
import { WorkspacePagination } from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatMetric } from "@/lib/overview-format";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { useMediaQuery } from "@/lib/workspace-hooks";
import { updateSearch } from "@/lib/workspace-search";
import { formatDuration } from "../media/media-duration";
import { TableState } from "../workspace/table-state";
import { useAnalyticsScope } from "./analytics-export";
import { engagementRate } from "./analytics-metrics";
import { AnalyticsPanels } from "./analytics-panels";
import { Cover } from "./dashboard-media";
import { InsightState } from "./insight-ui";
import { PlatformMark } from "./platform-mark";
import { PlatformProfilePanel } from "./platform-profile-panel";
import { VideoCompareDialog } from "./video-compare";
import { VideoDrawer } from "./video-performance";

export function AnalyticsDashboard() {
  const t = useTranslations("Analytics"),
    i = useTranslations("Insights"),
    p = useTranslations("Overview.platform");
  const {
    scope: baseScope,
    platform,
    account,
    range,
    custom,
    dates,
    rankBy,
    query: baseQuery,
    videos: baseVideos,
  } = useAnalyticsScope();
  const { role } = useDevSession();
  const isAdmin = role === userRoleSchema.enum.admin;
  const scope = isAdmin
    ? baseScope
      ? `${baseScope}&scope=all`
      : "scope=all"
    : baseScope;
  const query = isAdmin ? `${baseQuery}&scope=all` : baseQuery;
  const videos = isAdmin ? `${baseVideos}&scope=all` : baseVideos;
  const personalAccounts = useWorkspaceQuery(
    role && !isAdmin ? "/api/accounts" : null,
    accountListSchema,
  );
  const adminAccounts = useWorkspaceQuery(
    isAdmin ? "/api/overview/accounts" : null,
    analyticsAccountListSchema,
  );
  const accounts = isAdmin ? adminAccounts : personalAccounts;
  const accountRows: Array<SocialAccount | AnalyticsAccount> =
    accounts.data ?? [];
  const filtered = accountRows.filter(
    (a) => !platform || a.platform === platform,
  );
  const names = new Map(
    filtered.map((a) => [a.id, a.profile.alias ?? a.displayName]),
  );
  const scoped = filtered.filter((a) => !account || a.id === account);
  const [editing, setEditing] = useState(false);
  const trends = useWorkspaceQuery(
    role ? `/api/overview/trends?${query}&accounts=end` : null,
    trendResultSchema,
  );
  const format = useFormatter();
  const compact = useMediaQuery("(max-width: 40em)");
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 text-xs tabular-nums [&_[class~='recharts-responsive-container']]:overflow-x-clip [&_[class~='recharts-responsive-container']]:[overflow-clip-margin:4px]">
      <h1 className="sr-only print:static print:h-auto print:w-auto print:[clip:auto]">
        {t("title")}
      </h1>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {isAdmin && (
          <Badge className="shrink-0 whitespace-nowrap">
            {t("allSiteAccounts")}
          </Badge>
        )}
        <SegmentedGroup
          aria-label={i("platform")}
          className="min-h-9"
          value={platform ?? "all"}
          onValueChange={(value) =>
            updateSearch({
              platform: value === "all" ? null : value,
              socialAccountId: null,
              rankBy: null,
            })
          }
        >
          {[
            { value: "all", label: i("allPlatforms") },
            ...platformSchema.options.map((value) => ({
              value,
              label: p(value),
            })),
          ].map((item) => (
            <SegmentedItem
              key={item.value}
              value={item.value}
              className="px-2.5 text-sm data-[state=checked]:font-[650]"
            >
              {item.label}
            </SegmentedItem>
          ))}
        </SegmentedGroup>
        <ChoiceField
          searchable={true}
          renderOption={({ option }) => {
            const a = filtered.find((a) => a.id === option.value);
            return a ? (
              <div className="gap-[6px] flex min-w-0 items-center">
                <Avatar size={24} src={a.avatarUrl} name={a.displayName} />
                <PlatformMark platform={a.platform} />
                <p className="m-0 text-xs" style={{ overflowWrap: "anywhere" }}>
                  {option.label}
                  {"owner" in a && a.owner ? ` · ${a.owner.name}` : ""} ·{" "}
                  {t(a.status)}
                </p>
              </div>
            ) : (
              option.label
            );
          }}
          width="default"
          title={account ? names.get(account) : undefined}
          aria-label={i("account")}
          placeholder={i("allAccounts")}
          value={account ?? ""}
          onChange={(socialAccountId) =>
            updateSearch({ socialAccountId, rankBy: null })
          }
          options={[
            {
              value: "",
              label: accounts.data
                ? t(isAdmin ? "siteAccountsCount" : "accounts", {
                    count: names.size,
                  })
                : i("allAccounts"),
            },
            ...Array.from(names, ([value, label]) => ({ value, label })),
          ]}
        />
        <ChoiceField
          width="wide"
          aria-label={i("range")}
          value={editing || custom ? "custom" : range}
          onChange={(range) => {
            setEditing(range === "custom");
            if (range !== "custom")
              updateSearch({ range, from: null, to: null });
          }}
          options={[
            ...insightRangeSchema.options.map((value) => {
              const days = Number.parseInt(value, 10);
              const { from, to } = insightWindow({}, days);
              const date = (day: string) =>
                format.dateTime(new Date(day), {
                  month: "numeric",
                  day: "numeric",
                  year: compact ? "2-digit" : "numeric",
                  timeZone: "UTC",
                });
              return {
                value,
                label: t(compact ? "compactRange" : "range", {
                  days,
                  from: date(from),
                  to: date(shiftDay(to, -1)),
                }),
              };
            }),
            { value: "custom", label: i("custom") },
          ]}
        />
        {(editing || custom) && (
          <Dates
            key={`dates-${query}`}
            dates={dates}
            compact={compact}
            defaultOpen={editing && !custom}
          />
        )}
      </div>
      {account &&
        scoped[0] &&
        "platformProfile" in scoped[0] &&
        scoped[0].platformProfile && (
          <PlatformProfilePanel key={account} account={scoped[0]} />
        )}
      <AnalyticsPanels
        key={query}
        scope={scope}
        names={names}
        accounts={scoped}
        platform={platform}
        disconnected={accounts.data?.length === 0}
        data={trends.data}
        loading={trends.loading}
        error={!!trends.error}
      />
      <section className="flex min-w-0 flex-col rounded-panel border border-solid border-border bg-panel p-5 print:break-inside-avoid [&_h2]:m-0 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-[1.55] [&_p]:[overflow-wrap:anywhere]">
        <Ranking
          key={videos}
          scope={scope}
          videos={videos}
          query={query}
          names={names}
          rankBy={rankBy}
          connected={!!accounts.data?.length}
          tiktok={
            scoped.length
              ? scoped.some((a) => a.platform === platformSchema.enum.tiktok)
              : platform !== platformSchema.enum.youtube
          }
        />
      </section>
    </div>
  );
}

function Dates({
  dates,
  compact,
  defaultOpen,
}: {
  dates: { from: string; to: string };
  compact: boolean;
  defaultOpen: boolean;
}) {
  const i = useTranslations("Insights");
  const [open, setOpen] = useState(defaultOpen);
  const [draft, setDraft] = useState<DateRange | undefined>(() => ({
    from: parseDateOnly(dates.from),
    to: parseDateOnly(shiftDay(dates.to, -1)),
  }));
  const payload =
    draft?.from && draft?.to
      ? {
          from: format(draft.from, "yyyy-MM-dd"),
          to: shiftDay(format(draft.to, "yyyy-MM-dd"), 1),
        }
      : undefined;
  const valid = payload ? insightDatesSchema.safeParse(payload).success : false;
  const display = draft?.from
    ? draft.to
      ? `${format(draft.from, "yyyy-MM-dd")} – ${format(draft.to, "yyyy-MM-dd")}`
      : format(draft.from, "yyyy-MM-dd")
    : `${i("from")} – ${i("to")}`;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${i("from")} – ${i("to")}`}
            className="inline-flex h-9 w-72 max-w-full cursor-pointer items-center gap-2 rounded-control border border-solid border-border bg-panel px-3 text-left text-xs tabular-nums text-foreground hover:border-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
          >
            <span className="truncate">{display}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent className="p-3">
          <div className="grid gap-3">
            <Calendar
              mode="range"
              selected={draft}
              defaultMonth={draft?.from}
              numberOfMonths={compact ? 1 : 2}
              onSelect={setDraft}
            />
            <div className="flex items-center justify-between gap-3 border-t border-solid border-border pt-2">
              {!valid && draft?.from && draft?.to ? (
                <p className="m-0 text-xs text-muted-foreground" role="alert">
                  {i("invalidRange")}
                </p>
              ) : (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {display}
                </span>
              )}
              <Button
                size="sm"
                className="h-8 text-xs"
                disabled={!valid}
                onClick={() => {
                  if (!payload) return;
                  setOpen(false);
                  updateSearch(payload);
                }}
              >
                {i("apply")}
              </Button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
function Ranking({
  scope,
  videos,
  query,
  names,
  rankBy,
  connected,
  tiktok,
}: {
  scope: string;
  videos: string;
  query: string;
  names: Map<string, string>;
  rankBy: string;
  connected: boolean;
  tiktok: boolean;
}) {
  const [page, setPage] = useState(1);
  const t = useTranslations("Analytics"),
    i = useTranslations("Insights");
  const result = useWorkspaceQuery(
    `/api/overview/videos?${videos}&pageSize=10&page=${page}`,
    videosResultSchema,
  );
  const [opened, setOpened] = useState<VideoSummary | null>(null);
  const [selected, setSelected] = useState<Map<string, VideoSummary>>(
    () => new Map(),
  );
  const [comparing, setComparing] = useState(false);
  const f = useFormatter();
  const locale = useLocale();
  const { date } = useDisplayDates();
  const number = (n?: number | null) => formatMetric(n ?? null, locale, true);
  const exact = (n?: number | null) =>
    n == null ? undefined : formatMetric(n, locale);
  const extra = tiktok;
  const percent = (n?: number | null) =>
    n == null ? "—" : f.number(n / 100, "percent");
  const today = utcDay();
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const weekStart = shiftDay(today, dow === 0 ? -6 : 1 - dow);
  const weeklyUrl = `/api/overview/weekly-report/export?${scope ? `${scope}&` : ""}weekStart=${weekStart}`;
  const selectedList = [...selected.values()];
  const toggleVideo = (v: VideoSummary) => {
    const key = `${v.socialAccountId}:${v.platformVideoId}`;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else if (next.size < 4) next.set(key, v);
      return next;
    });
  };
  return (
    <>
      <div className="justify-between flex min-w-0 flex-wrap items-center gap-4">
        <h2 id="video-ranking" tabIndex={-1} className="scroll-mt-20">
          {t("ranking")}
        </h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {selected.size > 0 && (
            <Button
              variant="ghost"
              className="text-xs"
              onClick={() => setSelected(new Map())}
            >
              {t("compareClear")}
            </Button>
          )}
          <Button
            variant="outline"
            className="text-xs"
            disabled={selected.size < 2}
            onClick={() => setComparing(true)}
          >
            {t("compare", { count: selected.size })}
          </Button>
          <ChoiceField
            width="compact"
            aria-label={i("videoOrder")}
            value={rankBy}
            onChange={(rankBy) => updateSearch({ rankBy })}
            options={videoRankSchema.options
              .filter(
                (k) =>
                  tiktok ||
                  k === rankBy ||
                  (k !== videoRankSchema.enum.shares &&
                    k !== videoRankSchema.enum.rate),
              )
              .map((value) => ({ value, label: t(`sort.${value}`) }))}
          />
          <ReportExport label={t("weeklyCsv")} url={weeklyUrl} />
          <ReportExport url={`/api/overview/videos/export?${videos}`} />
        </div>
      </div>
      <section
        className="mt-[7px] overflow-auto print:overflow-visible [&_table]:whitespace-nowrap [&_table]:text-xs [&_table_tr]:h-auto [&_td]:py-[5px] [&_th]:bg-[color-mix(in_srgb,var(--color-border)_50%,transparent)] [&_th]:py-1 [&_th]:text-[0.72rem] [&_th]:font-medium [&_th]:text-muted-foreground print:[&_table]:whitespace-normal print:[&_table]:text-[8px] [&_:is(td,th):nth-child(n+6)]:text-right"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard scrolling for wide tables
        tabIndex={0}
        aria-label={t("ranking")}
      >
        <table className="w-full border-collapse text-left text-sm tabular-nums [&_td]:px-3 [&_th]:px-3 [&_td]:py-1.5 [&_th]:py-1.5">
          <TableHeader>
            <TableRow>
              <TableHead scope="col" className="w-10">
                <span className="sr-only">{t("compareTitle")}</span>
              </TableHead>
              {[
                { key: "position", className: "w-14" },
                { key: "video", className: "w-[32%] min-w-[260px]" },
                { key: "owner", className: "w-[15%] min-w-[140px]" },
                { key: "date", className: "w-[180px]" },
                { key: "duration", className: "w-20" },
                { key: "plays", className: "w-24" },
                ...(rankBy === videoRankSchema.enum.growth
                  ? [{ key: "growth", className: "w-24" }]
                  : []),
                { key: "likes", className: "w-24" },
                { key: "comments", className: "w-24" },
                ...(extra
                  ? [
                      { key: "shares", className: "w-24" },
                      { key: "rate", className: "w-24" },
                    ]
                  : []),
              ].map(({ key, className }) => (
                <TableHead scope="col" key={key} className={className}>
                  {t(key)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableState
              columns={
                9 +
                Number(rankBy === videoRankSchema.enum.growth) +
                (extra ? 2 : 0)
              }
              loading={result.loading}
            >
              {null}
            </TableState>
            {result.data?.items.map((v, index) => {
              const { views, likes, comments } = v.metrics;
              const rate = engagementRate(v);
              const key = `${v.socialAccountId}:${v.platformVideoId}`;
              const checked = selected.has(key);
              const limitReached = !checked && selected.size >= 4;
              return (
                <TableRow
                  key={JSON.stringify([v.socialAccountId, v.platformVideoId])}
                >
                  <TableCell>
                    <Checkbox
                      checked={checked}
                      disabled={limitReached}
                      aria-label={t("compareSelect", {
                        title: v.title ?? v.platformVideoId,
                      })}
                      title={limitReached ? t("compareMax") : undefined}
                      onCheckedChange={() => toggleVideo(v)}
                    />
                  </TableCell>
                  <TableCell>
                    <p className="font-semibold text-muted-foreground m-0 text-sm">
                      {(page - 1) * 10 + index + 1}
                    </p>
                  </TableCell>
                  <TableCell>
                    <button
                      type="button"
                      className="flex cursor-pointer items-center gap-[7px] border-0 bg-transparent p-0 text-left text-[inherit] text-foreground hover:[&_span]:underline hover:[&_span]:underline-offset-[3px] focus-visible:outline-offset-[-1px] focus-visible:[&_span]:underline focus-visible:[&_span]:underline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-50 [&_img]:h-[27px] [&_img]:w-[45px] [&_img]:rounded-[3px] [&_img]:object-cover [&_span]:max-w-[22vw] [&_span]:truncate"
                      onClick={() => setOpened(v)}
                    >
                      <Cover
                        remote={v.platformDetails?.coverUrl}
                        src={v.cover}
                        id={v.mediaFileId}
                      />
                      <span title={v.title ?? v.platformVideoId}>
                        {v.title ?? v.platformVideoId}
                      </span>
                    </button>
                  </TableCell>
                  <TableCell>
                    <div className="gap-[5px] flex min-w-0 items-center">
                      <PlatformMark platform={v.platform} />
                      {names.get(v.socialAccountId)}
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="text-muted-foreground text-xs">
                      {v.publishedAt ? date(new Date(v.publishedAt)) : "—"}
                    </span>
                    {v.publishedAtSource && (
                      <span className="ml-[5px] text-muted-foreground text-xs">
                        {t(`source.${v.publishedAtSource}`)}
                      </span>
                    )}
                  </TableCell>

                  {(
                    [
                      {
                        key: "duration",
                        value:
                          v.platformDetails?.durationSeconds == null
                            ? "—"
                            : formatDuration(v.platformDetails.durationSeconds),
                      },
                      {
                        key: "plays",
                        value: number(views.value),
                        title: exact(views.value),
                      },
                      ...(rankBy === videoRankSchema.enum.growth
                        ? [
                            {
                              key: "growth",
                              value: number(v.viewChange),
                              title: exact(v.viewChange),
                            },
                          ]
                        : []),
                      {
                        key: "likes",
                        value: number(likes.value),
                        title: exact(likes.value),
                      },
                      {
                        key: "comments",
                        value: number(comments.value),
                        title: exact(comments.value),
                      },
                      ...(extra
                        ? [
                            {
                              key: "shares",
                              value: number(v.shares),
                              title:
                                v.shares == null
                                  ? i(`states.${v.sharesStatus}`)
                                  : exact(v.shares),
                            },
                            { key: "rate", value: percent(rate) },
                          ]
                        : []),
                    ] as Array<{ key: string; value: string; title?: string }>
                  ).map(({ key, value, title }) => (
                    <TableCell className="relative" key={key} title={title}>
                      {value}
                      {key === "shares" && v.shares == null && (
                        <span className="sr-only">
                          {i(`states.${v.sharesStatus}`)}
                        </span>
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </table>
      </section>
      <InsightState {...result} />
      {result.data && !result.data.items.length && (
        <EmptyState
          className="mt-3"
          action={
            <Button size="sm" variant="outline" asChild className="text-xs">
              <Link href={connected ? "/publish" : "/accounts"}>
                {connected ? i("publishVideo") : t("connect")}
              </Link>
            </Button>
          }
        >
          {i("noRankedVideos")}
        </EmptyState>
      )}
      <WorkspacePagination
        className="pt-3"
        siblings={0}
        value={page}
        total={result.data?.pagination.totalPages}
        onChange={setPage}
      />
      <VideoDrawer
        video={opened}
        query={query}
        onClose={() => setOpened(null)}
      />
      <VideoCompareDialog
        videos={selectedList}
        query={query}
        open={comparing}
        onClose={() => setComparing(false)}
      />
    </>
  );
}
