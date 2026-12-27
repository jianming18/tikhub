"use client";

import {
  IconBrandTiktok,
  IconBrandYoutube,
  IconLayoutGrid,
  IconList,
  IconLoader,
  IconSearch,
} from "@tabler/icons-react";
import {
  accountListSchema,
  disconnectResultSchema,
  ERROR_CODES,
  type ErrorCode,
  oauthStartResponseSchema,
  type Platform,
  platformSchema,
  type SocialAccount,
  socialAccountSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { z } from "zod";
import {
  CollectionManager,
  useCollectionOptions,
} from "@/components/governance/collection-manager";
import { Button } from "@/components/shadcn/button";
import { EmptyState } from "@/components/shadcn/sections";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/shadcn/tabs";
import { Hint, ToolbarSlot } from "@/components/shadcn/workspace-elements";
import { ChoiceField, TextField } from "@/components/shadcn/workspace-fields";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { cn } from "@/lib/cn";
import { useDevSession } from "@/lib/dev-session";
import {
  jsonMutation,
  useWorkspaceAction,
  useWorkspaceQuery,
  workspaceRequest,
} from "@/lib/workspace-api";
import {
  DESKTOP_TOOLBAR_QUERY,
  useMediaQueryState,
} from "@/lib/workspace-hooks";
import { AccountActionDialogs } from "./account-action-dialogs";
import { AccountDetailsDrawer } from "./account-details-drawer";
import { type AccountFilter, filters, matchesStatus } from "./account-filter";
import { AccountGroups, AccountSummary } from "./account-panels";

const views = [
  ["grid", IconLayoutGrid],
  ["list", IconList],
] as const;
const platformIcons = {
  [platformSchema.enum.tiktok]: IconBrandTiktok,
  [platformSchema.enum.youtube]: IconBrandYoutube,
};
export function AccountsWorkspace({
  initialAccount,
  authorizationError,
}: {
  initialAccount?: string;
  authorizationError?: ErrorCode;
}) {
  const { mock, profile, profileError, retryProfile, role } = useDevSession();
  const isAdmin = role === userRoleSchema.enum.admin;
  const t = useTranslations("Accounts");
  const common = useTranslations("Business");
  const governance = useTranslations("Governance");
  const [group, setGroup] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<AccountFilter>("channelTotal");
  const [platformFilter, setPlatformFilter] = useState<string | null>(null);
  const [view, setView] = useState("grid");
  const searchField = useRef<HTMLInputElement>(null);
  const [managing, setManaging] = useState(false);
  const [detailsId, setDetailsId] = useState(initialAccount);
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const [revision, setRevision] = useState(0);
  const groups = useCollectionOptions("groups", revision);
  const desktop = useMediaQueryState(DESKTOP_TOOLBAR_QUERY);
  const accounts = useWorkspaceQuery("/api/accounts", accountListSchema);
  const listError = accounts.error ?? groups.error ?? profileError;
  const grouped = accounts.data?.filter(
    (a) => !group || a.profile.groupId === group,
  );
  const term = search.trim().replace(/^@/, "").toLowerCase();
  const filtered = grouped?.filter(
    (account) =>
      matchesStatus(account, filter) &&
      (!platformFilter || account.platform === platformFilter) &&
      (!term ||
        [
          account.displayName,
          account.username,
          account.profile.alias,
          account.owner?.name,
          account.owner?.email,
        ].some((name) => name?.toLowerCase().includes(term))),
  );
  const filtering = !!(
    search ||
    group ||
    platformFilter ||
    filter !== "channelTotal"
  );
  function clearFilters() {
    setSearch("");
    setGroup(null);
    setPlatformFilter(null);
    setFilter("channelTotal");
  }
  const action = useWorkspaceAction();
  const [notice, setNotice] = useState<
    | "bound"
    | "authorized"
    | "synced"
    | "syncQueued"
    | "removed"
    | "revocationPending"
    | "pausedNotice"
    | "resumedNotice"
    | undefined
  >();
  const [remove, setRemove] = useState<SocialAccount>();
  const [busy, setBusy] = useState<string>();
  const [errorScope, setErrorScope] = useState<string>();

  const cooldownAccountId =
    !remove && action.error === ERROR_CODES.SYNC_COOLDOWN_ACTIVE
      ? errorScope
      : undefined;

  function mutate(
    key: string,
    message: NonNullable<typeof notice>,
    run: () => Promise<unknown>,
  ) {
    void action.run(async () => {
      setNotice(undefined);
      setBusy(key);
      setErrorScope(key);
      try {
        const result = await run();
        setNotice(
          message === "removed" &&
            disconnectResultSchema.parse(result).googleRevocationPending
            ? "revocationPending"
            : message,
        );
        accounts.reload();
        if (message === "authorized" || message === "bound") {
          setDetailsId(socialAccountSchema.parse(result).id);
          if (message === "authorized") setRevision((value) => value + 1);
        }
        if (message === "bound" || message === "removed") {
          retryProfile();
          setRevision((value) => value + 1);
        }
        if (message === "removed" && detailsId === key) {
          setDetailsId(undefined);
        }
        setRemove(undefined);
        setErrorScope(undefined);
      } finally {
        setBusy(undefined);
      }
    });
  }

  const [request, setRequest] = useState<{
    platform: Platform;
    accountId?: string;
  }>();
  function authorize(platform: Platform, accountId?: string) {
    setRequest({ platform, accountId });
  }
  function startAuthorization({
    platform,
    accountId,
  }: {
    platform: Platform;
    accountId?: string;
  }) {
    setRequest(undefined);
    if (!mock) {
      void action.run(async () => {
        const key = accountId ?? platform;
        setBusy(key);
        setErrorScope(key);
        try {
          const query = new URLSearchParams(accountId ? { accountId } : {});
          const { authorizeUrl } = await workspaceRequest(
            `/api/accounts/oauth/${platform}/start?${query}`,
            oauthStartResponseSchema,
            { headers: { accept: "application/json" } },
          );
          window.location.assign(authorizeUrl);
        } finally {
          setBusy(undefined);
        }
      });
      return;
    }
    mutate(accountId ?? platform, accountId ? "authorized" : "bound", () =>
      workspaceRequest(
        `/api/accounts/oauth/${platform}/start`,
        socialAccountSchema,
        jsonMutation("POST", { accountId }),
      ),
    );
  }

  const tools = (
    <div className="flex items-center gap-[0.45rem] @max-[33rem]:flex-wrap [&_button]:min-h-9 [&_button]:flex-[1_0_auto] [&_button]:px-[0.65rem] [&_button]:text-[0.8125rem] [&_button]:text-primary-foreground @max-[33rem]:[&_button]:h-[2.2rem] [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-focus [&_button:where(:not(:disabled,[data-disabled],[data-loading])):hover]:brightness-[0.94]">
      {platformSchema.options.map((platform) => {
        const Icon = platformIcons[platform];
        const name = common(`platforms.${platform}`);
        return (
          <Button
            disabled={
              (action.pending && busy !== platform) || busy === platform
            }
            aria-busy={busy === platform}
            size="sm"
            className={cn("bg-primary text-xs")}
            key={platform}
            onClick={() => authorize(platform)}
          >
            {busy === platform && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {<Icon size={16} />}
            {desktop
              ? t("bindChannel", {
                  platform: name,
                  type: t(
                    platform === platformSchema.enum.tiktok
                      ? "tiktokAuth"
                      : "youtubeAuth",
                  ),
                })
              : t("bind", { platform: name })}
          </Button>
        );
      })}
    </div>
  );
  return (
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-4 text-[0.8125rem] tabular-nums [&_*]:focus-visible:outline-2 [&_*]:focus-visible:outline-offset-2 [&_*]:focus-visible:outline-focus">
      {desktop === true ? (
        <ToolbarSlot target="#account-tools">{tools}</ToolbarSlot>
      ) : desktop === false ? (
        tools
      ) : null}
      <h1 className="sr-only">{t("heading")}</h1>
      <AccountSummary
        profile={profile}
        accounts={accounts.data}
        isAdmin={isAdmin}
        filter={filter}
        onFilter={(key) => {
          if (key === "channelTotal") clearFilters();
          else setFilter(key);
        }}
      />
      <Tabs
        className="grid grid-cols-[minmax(0,1fr)] gap-4 @max-[33rem]:gap-3"
        value={view}
        onValueChange={(next) => {
          if (next) setView(next);
        }}
      >
        <div className="flex flex-wrap items-center gap-3 @max-[33rem]:[&_[role=tab]]:flex-1 @max-[33rem]:[&_[role=tab]]:justify-center @max-[33rem]:[&_[role=tablist]]:w-full">
          <TabsList
            className="max-w-full overflow-x-auto [&>button]:shrink-0"
            aria-label={t("view")}
          >
            {views.map(([value, Icon]) => (
              <TabsTrigger
                className="inline-flex items-center justify-center gap-2"
                key={value}
                value={value}
              >
                {<Icon size={16} aria-hidden />}
                {t(value)}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="flex min-w-0 flex-[1_1_54rem] flex-wrap items-center gap-3 @max-[50rem]:grid @max-[50rem]:grid-cols-2 @max-[50rem]:[&>div:first-child]:col-span-full @max-[50rem]:[&_input:not([type=checkbox])]:h-9 [&>div]:min-w-0 [&>div:first-child]:min-w-[14rem] [&>div:first-child]:flex-1 [&_button]:bg-panel @max-[33rem]:[&_button]:h-[2.2rem] [&_button:hover]:bg-selected [&_input::placeholder]:text-muted-foreground [&_input:focus]:outline-2 [&_input:focus]:outline-offset-2 [&_input:focus]:outline-focus [&_input:not(:checked)]:border-hover">
            <TextField
              ref={searchField}
              aria-label={t(isAdmin ? "findAccountAdmin" : "findAccount")}
              placeholder={t(isAdmin ? "findAccountAdmin" : "findAccount")}
              startIcon={<IconSearch size={16} aria-hidden />}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
            <div className="flex items-center gap-2 @max-[50rem]:col-span-full @max-[62rem]:[&_button]:h-9 @max-[62rem]:[&_button]:w-9 @max-[62rem]:[&_button]:px-0">
              <ChoiceField
                width="default"
                aria-label={governance("group")}
                placeholder={governance("allGroups")}
                options={groups.options}
                disabled={groups.loading || !!groups.error}
                value={group}
                onChange={setGroup}
                searchable={true}
                clearable={true}
                clearLabel={common("clear")}
              />
              <Hint label={governance("groups")}>
                <Button
                  variant="outline"
                  className="text-xs"
                  aria-label={governance("groups")}
                  onClick={() => setManaging(true)}
                >
                  {governance("groups")}
                </Button>
              </Hint>
            </div>
            <ChoiceField
              width="compact"
              aria-label={governance("platformLabel")}
              value={platformFilter ?? "all"}
              onChange={(value) =>
                setPlatformFilter(value === "all" ? null : value)
              }
              options={[
                { value: "all", label: t("allPlatforms") },
                ...platformSchema.options.map((value) => ({
                  value,
                  label: common(`platforms.${value}`),
                })),
              ]}
            />
            <ChoiceField
              width="compact"
              aria-label={governance("connection")}
              value={filter}
              onChange={(value) =>
                setFilter(filters.find((f) => f === value) ?? "channelTotal")
              }
              options={filters.map((value) => ({
                value,
                label: value === "channelTotal" ? t("allStates") : t(value),
              }))}
            />
          </div>
        </div>
        {filtering && (
          <div className="gap-3 flex min-w-0 flex-wrap items-center">
            {filtered && grouped && (
              <p className="text-muted-foreground m-0 text-sm" role="status">
                {t(group ? "groupMatches" : "matches", {
                  count: filtered.length,
                  total: grouped.length,
                })}
              </p>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                clearFilters();
                searchField.current?.focus();
              }}
            >
              {t("clearSearch")}
            </Button>
          </div>
        )}
        {!accounts.error && <BusinessError error={listError} />}
        {!remove && !cooldownAccountId && (
          <BusinessError error={action.error ?? authorizationError} />
        )}
        {notice === "revocationPending" && (
          <div className="text-sm text-muted-foreground" role="status">
            {t(notice)}
          </div>
        )}
        {notice && notice !== "revocationPending" && (
          <BusinessNotice>
            {notice === "pausedNotice" || notice === "resumedNotice"
              ? governance(notice)
              : t(notice)}
          </BusinessNotice>
        )}
        {views.map(([value]) => (
          <TabsContent key={value} value={value}>
            <AccountGroups
              accounts={filtered ?? []}
              list={value === "list"}
              loading={accounts.loading && !accounts.data}
              feedback={
                accounts.error ? (
                  <BusinessError error={accounts.error} />
                ) : filtered?.length === 0 ? (
                  <EmptyState>
                    {t(filtering ? "noMatches" : "empty")}
                  </EmptyState>
                ) : null
              }
              cooldownAccountId={cooldownAccountId}
              pending={action.pending}
              busy={busy}
              onOpen={(account, trigger) => {
                detailTrigger.current = trigger;
                setDetailsId(account.id);
              }}
              onAuthorize={(account) => authorize(account.platform, account.id)}
              onPause={(a) =>
                mutate(a.id, a.paused ? "resumedNotice" : "pausedNotice", () =>
                  workspaceRequest(
                    `/api/accounts/${encodeURIComponent(a.id)}`,
                    z.null(),
                    jsonMutation("PATCH", { paused: !a.paused }),
                  ),
                )
              }
              onSync={(account) =>
                mutate(account.id, mock ? "synced" : "syncQueued", () =>
                  workspaceRequest(
                    `/api/accounts/${account.id}/sync`,
                    socialAccountSchema,
                    { method: "POST" },
                  ),
                )
              }
            />
          </TabsContent>
        ))}
      </Tabs>
      {managing && (
        <CollectionManager
          kind="groups"
          onClose={() => setManaging(false)}
          onChanged={(deletedId) => {
            if (deletedId === group) setGroup(null);
            setRevision((value) => value + 1);
            accounts.reload();
          }}
        />
      )}
      {detailsId && (
        <AccountDetailsDrawer
          key={detailsId}
          confirming={!!request || !!remove}
          id={detailsId}
          owner={accounts.data?.find((item) => item.id === detailsId)?.owner}
          connectedAt={
            accounts.data?.find((item) => item.id === detailsId)?.createdAt
          }
          paused={
            accounts.data?.find((item) => item.id === detailsId)?.paused ??
            false
          }
          pending={action.pending}
          groups={groups.options}
          revision={revision}
          onClose={() => {
            setDetailsId(undefined);
            if (initialAccount) {
              const url = new URL(window.location.href);
              if (url.searchParams.get("account") === initialAccount) {
                url.searchParams.delete("account");
                window.history.replaceState(null, "", url);
              }
            }
            requestAnimationFrame(() =>
              (detailTrigger.current ?? searchField.current)?.focus(),
            );
          }}
          onAuthorize={(account) => authorize(account.platform, account.id)}
          onPause={(account) => {
            const current =
              accounts.data?.find((item) => item.id === account.id)?.paused ??
              false;
            mutate(account.id, current ? "resumedNotice" : "pausedNotice", () =>
              workspaceRequest(
                `/api/accounts/${encodeURIComponent(account.id)}`,
                z.null(),
                jsonMutation("PATCH", { paused: !current }),
              ),
            );
          }}
          onRemove={(account) => {
            const target = accounts.data?.find(
              (item) => item.id === account.id,
            );
            if (!target) return;
            action.clear();
            setRemove(target);
          }}
          onChanged={() => {
            accounts.reload();
            groups.reload();
          }}
          busy={busy === detailsId}
          authorizationError={
            errorScope === detailsId ? action.error : undefined
          }
        />
      )}
      <AccountActionDialogs
        request={request}
        remove={remove}
        mock={mock}
        pending={action.pending}
        error={action.error}
        onCloseRequest={() => setRequest(undefined)}
        onStartAuth={startAuthorization}
        onCloseRemove={() => {
          setRemove(undefined);
          action.clear();
        }}
        onConfirmRemove={(account) =>
          mutate(account.id, "removed", () =>
            workspaceRequest(
              `/api/accounts/${account.id}`,
              disconnectResultSchema,
              { method: "DELETE" },
            ),
          )
        }
      />
    </div>
  );
}
