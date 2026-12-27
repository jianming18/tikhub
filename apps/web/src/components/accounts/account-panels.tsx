import {
  IconAlertCircleFilled,
  IconBrandTiktok,
  IconBrandYoutubeFilled,
  IconCheck,
  IconCircleCheckFilled,
  IconInfoCircle,
  IconLoader,
  IconPlayerPause,
} from "@tabler/icons-react";
import {
  type AccountListItem,
  canSelectForPublishing,
  ERROR_CODES,
  type Profile,
  permissionReport,
  platformSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";
import { Avatar, TableViewport } from "@/components/shadcn/workspace-elements";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatMetric } from "@/lib/overview-format";
import { TableState } from "../workspace/table-state";
import { type AccountFilter, filters, matchesStatus } from "./account-filter";

const states = socialAccountStatusSchema.enum;
const platforms = platformSchema.enum;

export function AccountSummary({
  accounts,
  profile,
  isAdmin = false,
  filter,
  onFilter,
}: {
  accounts?: AccountListItem[];
  profile?: Profile;
  isAdmin?: boolean;
  filter: AccountFilter;
  onFilter: (value: AccountFilter) => void;
}) {
  const t = useTranslations("Accounts");
  const format = useFormatter();
  const colors = {
    channelTotal: undefined,
    activeCount: "text-primary",
    reauthCount: "text-muted-foreground",
    syncIssues: "text-foreground",
  };
  return (
    <section
      className="grid grid-cols-4 gap-px overflow-hidden rounded-panel border border-solid border-border bg-border @max-[49rem]:grid-cols-2 @max-[18rem]:grid-cols-1 [&_strong]:text-[1.375rem] [&_strong]:font-semibold [&_strong]:leading-[1.875rem] [&_strong:not([class])]:text-foreground"
      aria-label={t("allStats")}
    >
      {filters.map((key) => {
        const count = accounts?.filter((a) => matchesStatus(a, key)).length;
        return (
          <button
            type="button"
            className="min-w-0 cursor-pointer border-0 bg-panel px-4 py-3 text-left text-foreground [overflow-wrap:anywhere] hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus aria-pressed:bg-selected disabled:cursor-not-allowed disabled:opacity-50 @max-[33rem]:px-3"
            key={key}
            aria-pressed={filter === key}
            onClick={() => onFilter(key)}
          >
            <div className="mb-[0.35rem] flex items-start gap-[0.45rem] text-[0.8125rem] @max-[33rem]:text-[0.76rem] [&_svg]:ms-auto [&_svg]:shrink-0 [&_svg]:text-focus">
              {t(key)}
              {filter === key && <IconCheck size={16} aria-hidden />}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground @max-[33rem]:text-[0.8rem]">
              <strong className={colors[key]}>
                {key === "channelTotal" && profile?.quotaTier && !isAdmin
                  ? t("quota", {
                      used: count ?? profile.usage.connectedAccounts,
                      limit: profile.quotaTier.maxAccounts,
                    })
                  : (count ?? "—")}
              </strong>
              {key === "activeCount" && (
                <span>
                  {accounts?.length && count !== undefined
                    ? format.number(count / accounts.length, "percent")
                    : "—"}
                </span>
              )}
            </div>
          </button>
        );
      })}
    </section>
  );
}
type Actions = {
  pending: boolean;
  busy?: string;
  cooldownAccountId?: string;
  onOpen: (account: AccountListItem, trigger: HTMLButtonElement) => void;
  onPause: (account: AccountListItem) => void;
  onSync: (account: AccountListItem) => void;
  onAuthorize: (account: AccountListItem) => void;
};

type ViewProps = Actions & {
  accounts: AccountListItem[];
  list: boolean;
  loading: boolean;
  feedback: ReactNode;
};
export function AccountGroups({
  accounts,
  list,
  loading,
  feedback,
  ...actions
}: ViewProps) {
  const t = useTranslations("Accounts");
  const common = useTranslations("Business");
  if (list)
    return (
      <ConnectionTable
        accounts={accounts}
        loading={loading}
        feedback={feedback}
        {...actions}
      />
    );
  if (loading)
    return (
      <div
        className="grid grid-cols-4 gap-4 @max-[60rem]:grid-cols-3 @max-[49rem]:grid-cols-2 @max-[33rem]:grid-cols-1"
        role="status"
        aria-label={common("loading")}
      >
        {[0, 1, 2, 3].map((key) => (
          <div
            className="flex min-w-0 flex-col gap-4 rounded-panel border border-solid border-border bg-panel p-5"
            key={key}
          >
            <Skeleton className="w-[70%] h-[38px]" />
            <Skeleton className="w-[45%] h-[20px]" />
            <Skeleton className="h-[15px]" />
            <Skeleton className="w-[80%] h-[15px]" />
            <Skeleton className="h-[32px]" />
          </div>
        ))}
      </div>
    );
  if (feedback)
    return (
      <div className="grid min-h-[14rem] grid-cols-[minmax(0,1fr)] items-center gap-4">
        {feedback}
      </div>
    );
  const groups = platformSchema.options
    .map((platform) => ({
      platform,
      rows: accounts.filter((a) => a.platform === platform),
    }))
    .filter(({ rows }) => rows.length > 0);
  const paired =
    groups.length === 2 && groups.every(({ rows }) => rows.length <= 2);
  return (
    <div
      className="group/platforms grid grid-cols-[minmax(0,1fr)] gap-4 @min-[39rem]:data-[paired]:grid-cols-2 [&>section]:flex [&>section]:min-w-0 [&>section]:flex-col"
      data-paired={paired || undefined}
    >
      {groups.map(({ platform, rows }) => {
        return (
          <section key={platform}>
            <h2 className="m-0 mb-[0.63rem] flex items-center gap-[0.45rem] text-[0.86rem] font-semibold [&_svg]:shrink-0">
              {platform === platforms.tiktok ? (
                <IconBrandTiktok
                  size={18}
                  className="text-muted-foreground [filter:drop-shadow(1.5px_1px_var(--color-foreground))]"
                />
              ) : (
                <IconBrandYoutubeFilled size={18} className="text-foreground" />
              )}
              {t("channels", {
                platform: common(`platforms.${platform}`),
                count: rows.length,
              })}
            </h2>
            <div className="grid flex-1 grid-cols-4 gap-4 @max-[60rem]:grid-cols-3 @max-[49rem]:grid-cols-2 @max-[33rem]:grid-cols-1 @min-[39rem]:group-data-[paired]/platforms:grid-cols-1 @min-[62rem]:group-data-[paired]/platforms:[&:has(>article:nth-child(2))]:grid-cols-2 [&:has(>article:only-child)]:grid-cols-1 [&:has(>article:only-child)_div[data-account-actions]]:max-w-[23rem] [&_article]:flex [&_article]:flex-col [&_article]:items-start [&_article]:gap-3 [&_article]:text-[0.8125rem] [&_article]:leading-[1.35] [&_article]:text-muted-foreground @max-[33rem]:[&_article]:text-[0.8rem]">
              {rows.map((a) => (
                <AccountCard key={a.id} account={a} {...actions} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
function AccountIdentity({
  account: a,
  onOpen,
}: {
  account: AccountListItem;
  onOpen: Actions["onOpen"];
}) {
  const name = a.profile.alias ?? a.displayName;
  const tt = a.platform === platforms.tiktok;
  return (
    <button
      type="button"
      data-person=""
      className="mb-[0.12rem] flex max-w-full cursor-pointer items-center gap-[0.6rem] border-0 bg-transparent p-0 text-left text-[inherit] leading-[1.35] text-foreground hover:[&_b]:text-focus disabled:cursor-not-allowed disabled:opacity-50 [&>span:where(:last-child)]:min-w-0 [&_b]:mb-[0.08rem] [&_b]:block [&_b]:max-w-full [&_b]:truncate [&_b]:text-sm [&_b]:font-semibold [&_b]:text-foreground [&_span_span]:block [&_span_span]:max-w-full [&_span_span]:truncate"
      onClick={(e) => onOpen(a, e.currentTarget)}
    >
      <Avatar
        fallbackClass={
          {
            placeholder: tt
              ? "bg-[color-mix(in_srgb,var(--color-muted-foreground)_13%,var(--color-panel))] text-muted-foreground"
              : "bg-[color-mix(in_srgb,var(--color-focus)_15%,var(--color-panel))] text-focus",
          }.placeholder
        }
        size={38}
        src={a.avatarUrl}
        alt=""
        name={name}
      />
      <span>
        <b title={name}>{name}</b>
        <span
          title={
            a.owner
              ? `@${a.username} · ${a.owner.name} (${a.owner.email})`
              : a.username
          }
        >
          @{a.username}
          {a.owner ? ` · ${a.owner.name}` : ""}
        </span>
      </span>
    </button>
  );
}
function AccountStatus({ account: a }: { account: AccountListItem }) {
  const t = useTranslations("Accounts");
  const g = useTranslations("Governance");
  const StatusIcon =
    a.status === states.active ? IconCircleCheckFilled : IconAlertCircleFilled;
  return (
    <span
      className="flex w-fit items-center gap-1 rounded-[1rem] border border-solid border-[color-mix(in_srgb,currentColor_35%,transparent)] bg-[color-mix(in_srgb,currentColor_10%,transparent)] px-[0.4rem] py-[0.08rem] text-[0.8125rem] font-semibold text-primary data-[warning]:text-muted-foreground @max-[33rem]:text-xs"
      data-warning={a.paused || a.status !== states.active || undefined}
    >
      {a.paused ? <IconPlayerPause size={13} /> : <StatusIcon size={13} />}{" "}
      {a.paused && g("paused")} {a.paused && " · "}
      {t(`statuses.${a.status}`)}
    </span>
  );
}
function AccountCard({
  account: a,
  ...actions
}: Actions & { account: AccountListItem }) {
  const t = useTranslations("Accounts");
  const { timestamp } = useDisplayDates();
  return (
    <article
      className="min-w-0 rounded-panel border border-solid border-border bg-panel p-5"
      aria-label={a.profile.alias ?? a.displayName}
    >
      <div className="w-full gap-2 justify-between flex min-w-0 flex-wrap items-center">
        <AccountIdentity account={a} onOpen={actions.onOpen} />
        <AccountStatus account={a} />
      </div>
      <span>
        {t("lastSynced", {
          date: a.lastSyncedAt ? timestamp(a.lastSyncedAt) : t("never"),
        })}
      </span>
      <AccountActions account={a} {...actions} />
    </article>
  );
}
function AccountActions({
  account: a,
  cooldownAccountId,
  pending,
  busy,
  onAuthorize,
  onPause,
  onSync,
  onOpen,
}: Actions & { account: AccountListItem }) {
  const t = useTranslations("Accounts");
  const common = useTranslations("Business");
  const g = useTranslations("Governance");
  const publish = useTranslations("Publish");
  const expired = a.status === states.reauth_required;
  const active = a.status === states.active;
  const report = permissionReport(a.platform, a.grantedScopes);
  const needsUpload =
    !a.paused && active && report.known && !canSelectForPublishing(a);
  const review =
    active && !needsUpload && (!report.known || report.missing.length > 0);
  return (
    <>
      {cooldownAccountId === a.id && (
        <span role="status" className="text-muted-foreground">
          {common(`errors.${ERROR_CODES.SYNC_COOLDOWN_ACTIVE}`)}
        </span>
      )}
      {review && (
        <Button
          size="sm"
          variant="outline"
          className="text-xs"
          onClick={(event) => onOpen(a, event.currentTarget)}
        >
          {g(report.known ? "partialPermissions" : "unknownPermissions")}
        </Button>
      )}
      {needsUpload && (
        <Button
          size="sm"
          variant="outline"
          className="text-xs"
          disabled={pending}
          onClick={() => onAuthorize(a)}
        >
          {publish("grantUpload")}
        </Button>
      )}
      <div
        data-account-actions=""
        className="mt-auto flex w-full flex-wrap items-center gap-2 [&_button]:h-9 [&_button]:min-w-fit [&_button]:flex-1 [&_button]:bg-panel [&_button]:px-[0.28rem] [&_button]:text-[0.8125rem] [&_button]:font-medium @max-[33rem]:[&_button]:text-[0.8rem] [&_button:disabled]:text-muted-foreground [&_button:hover:not(:disabled)]:bg-selected"
      >
        {a.paused && !expired ? (
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => onPause(a)}
          >
            {g("resume")}
          </Button>
        ) : (
          <Button
            disabled={
              (pending && busy !== a.id) ||
              (!expired && a.status !== states.active) ||
              busy === a.id
            }
            aria-busy={busy === a.id}
            variant="outline"
            className={
              expired
                ? "border-current bg-[color-mix(in_srgb,var(--color-muted-foreground)_8%,var(--color-panel))] text-muted-foreground"
                : undefined
            }
            onClick={() => (expired ? onAuthorize(a) : onSync(a))}
          >
            {busy === a.id && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {t(expired ? "reauthorize" : "sync")}
          </Button>
        )}
        <Button variant="outline" onClick={(e) => onOpen(a, e.currentTarget)}>
          {t("manage")}
        </Button>
      </div>
    </>
  );
}
function ConnectionTable({
  accounts,
  loading,
  feedback,
  ...actions
}: Omit<ViewProps, "list">) {
  const t = useTranslations("Accounts");
  const g = useTranslations("Governance");
  const common = useTranslations("Business");
  const locale = useLocale();
  const { timestamp } = useDisplayDates();
  return (
    <section className="min-w-0 rounded-panel border border-solid border-border bg-panel p-5">
      <h2 className="m-0 mb-[0.63rem] flex items-center gap-[0.45rem] text-[0.86rem] font-semibold [&_svg]:shrink-0">
        {g("health")}
      </h2>
      <TableViewport
        style={{ containerType: "inline-size" }}
        minWidth="55rem"
        className="[&_table]:min-w-[55rem] [&_table]:text-[0.8125rem] [&_td]:max-w-[16rem] [&_td]:px-[0.6rem] [&_td]:py-[0.44rem] [&_td]:[overflow-wrap:anywhere] [&_th]:whitespace-nowrap [&_th]:bg-[color-mix(in_srgb,var(--color-muted-foreground)_10%,transparent)] [&_th]:px-[0.6rem] [&_th]:py-[0.44rem] [&_:is(th,td):nth-last-child(-n+4)]:text-end [&_button[data-person]]:max-w-[12rem]"
        role="region"
        aria-label={g("health")}
        tabIndex={0}
      >
        <table className="w-full border-collapse text-left text-sm tabular-nums">
          <TableHeader>
            <TableRow>
              {(
                [
                  "platformLabel",
                  "accountName",
                  "endpoint",
                  "connection",
                  "syncTime",
                ] as const
              ).map((key) => (
                <TableHead scope="col" key={key}>
                  {g(key)}
                </TableHead>
              ))}
              <TableHead scope="col">{t("actions")}</TableHead>
              <TableHead scope="col">
                {t("fans")} / {t("subs")}
              </TableHead>
              <TableHead scope="col">{t("videos")}</TableHead>
              <TableHead scope="col">{t("totalViews")}</TableHead>
              <TableHead scope="col">{t("totalLikes")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableState columns={10} loading={loading}>
              {feedback}
            </TableState>
            {accounts.map((a) => (
              <TableRow key={a.id}>
                <TableCell style={{ whiteSpace: "nowrap" }}>
                  {common(`platforms.${a.platform}`)}
                </TableCell>
                <TableCell className="min-w-[175px]">
                  <AccountIdentity account={a} onOpen={actions.onOpen} />
                </TableCell>
                <TableCell className="min-w-[170px]">
                  {a.traffic.requests === null
                    ? "—"
                    : g("apiCalls", {
                        requests: a.traffic.requests,
                        limited: formatMetric(a.traffic.limited, locale),
                        ms: formatMetric(a.traffic.averageMs, locale),
                      })}
                  <div>
                    {g("lastApiSuccess", {
                      date: a.traffic.lastSuccessAt
                        ? timestamp(a.traffic.lastSuccessAt)
                        : "—",
                    })}
                  </div>
                </TableCell>
                <TableCell className="min-w-[145px]">
                  <AccountStatus account={a} />
                </TableCell>
                <TableCell className="min-w-[140px]">
                  {a.lastSyncedAt ? timestamp(a.lastSyncedAt) : t("never")}
                </TableCell>
                <TableCell className="min-w-[235px]">
                  <AccountActions account={a} {...actions} />
                </TableCell>
                <TableCell
                  title={
                    a.followerCount == null
                      ? undefined
                      : formatMetric(a.followerCount, locale)
                  }
                >
                  {formatMetric(a.followerCount, locale, true)}
                </TableCell>
                <TableCell
                  title={
                    a.videoCount == null
                      ? undefined
                      : formatMetric(a.videoCount, locale)
                  }
                >
                  {formatMetric(a.videoCount, locale, true)}
                </TableCell>
                <TableCell
                  title={
                    a.totalViews == null
                      ? undefined
                      : formatMetric(a.totalViews, locale)
                  }
                >
                  {formatMetric(a.totalViews, locale, true)}
                </TableCell>
                <TableCell
                  title={
                    a.totalLikes == null
                      ? undefined
                      : formatMetric(a.totalLikes, locale)
                  }
                >
                  {formatMetric(a.totalLikes, locale, true)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </table>
      </TableViewport>
      <div className="mt-[0.55rem] flex items-center gap-[0.4rem] text-[0.8125rem] text-muted-foreground [&_svg]:shrink-0">
        <IconInfoCircle size={16} />
        {g("oauthNote")}
      </div>
    </section>
  );
}
