"use client";

import {
  IconChevronLeft,
  IconChevronRight,
  IconPlus,
} from "@tabler/icons-react";
import type { SocialAccount } from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/cn";
import { AccountAvatar } from "../platform-cards";

export function CalendarChannels({
  accounts,
  selectedId,
  onSelect,
}: {
  accounts?: SocialAccount[];
  selectedId?: string;
  onSelect: (id: string | undefined) => void;
}) {
  const t = useTranslations("PublishCalendar");
  const shell = useTranslations("Shell");
  const [collapsed, setCollapsed] = useState(false);
  const visible = accounts ?? [];
  return (
    <aside
      aria-label={t("account")}
      className={cn(
        "flex w-full shrink-0 flex-col gap-2.5 rounded-panel border border-solid border-border bg-panel p-3 transition-[width] duration-150 lg:self-stretch",
        collapsed ? "lg:w-[76px] lg:items-center lg:px-2" : "lg:w-[260px]",
      )}
    >
      <div
        className={cn(
          "flex w-full items-center gap-2 px-1",
          collapsed ? "justify-center" : "justify-between",
        )}
      >
        {!collapsed && (
          <div className="m-0 flex min-w-0 items-center gap-1.5 text-sm font-semibold">
            <span className="truncate">{t("account")}</span>
            {accounts && (
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {visible.length}
              </span>
            )}
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          className="hidden h-7 w-7 shrink-0 p-0 lg:inline-flex"
          aria-expanded={!collapsed}
          aria-label={
            collapsed ? shell("expandSidebar") : shell("collapseSidebar")
          }
          title={collapsed ? shell("expandSidebar") : shell("collapseSidebar")}
          onClick={() => setCollapsed((prev) => !prev)}
        >
          {collapsed ? (
            <IconChevronRight size={14} aria-hidden />
          ) : (
            <IconChevronLeft size={14} aria-hidden />
          )}
        </Button>
      </div>
      <div className="scrollbar-none flex max-h-[24rem] min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto overscroll-contain lg:max-h-none">
        <button
          type="button"
          aria-pressed={!selectedId}
          aria-label={t("allAccounts")}
          title={collapsed ? t("allAccounts") : undefined}
          onClick={() => onSelect(undefined)}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-control border border-solid border-transparent bg-transparent py-2 text-sm text-inherit hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-focus",
            collapsed
              ? "justify-center px-1"
              : "justify-between px-2.5 text-left",
            !selectedId && "border-border bg-muted font-semibold",
          )}
        >
          <span className={cn("truncate", collapsed && "text-xs")}>
            {collapsed ? visible.length : t("allAccounts")}
          </span>
        </button>
        {accounts && visible.length === 0 && !collapsed && (
          <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
            {t("noAccounts")}
          </div>
        )}
        {visible.map((account) => {
          const active = selectedId === account.id;
          return (
            <button
              key={account.id}
              type="button"
              aria-pressed={active}
              aria-label={`${account.displayName} (@${account.username})`}
              title={
                collapsed
                  ? `${account.displayName} (@${account.username})`
                  : undefined
              }
              onClick={() => onSelect(active ? undefined : account.id)}
              className={cn(
                "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-control border border-solid border-transparent bg-transparent py-1.5 text-left text-inherit hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-focus",
                collapsed ? "justify-center px-1" : "px-2",
                active && "border-primary/40 bg-muted font-semibold",
              )}
            >
              <AccountAvatar account={account} />
              {!collapsed && (
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm leading-tight">
                    {account.displayName}
                  </span>
                  <span
                    className="truncate text-xs leading-tight font-normal text-muted-foreground"
                    title={
                      account.owner
                        ? `@${account.username} · ${account.owner.name} (${account.owner.email})`
                        : `@${account.username}`
                    }
                  >
                    @{account.username}
                    {account.owner ? ` · ${account.owner.name}` : ""}
                  </span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <Button
        asChild
        variant="outline"
        className={cn("mt-auto h-9", collapsed ? "w-9 p-0" : "w-full")}
        title={collapsed ? t("addAccount") : undefined}
      >
        <Link href="/accounts" aria-label={t("addAccount")}>
          {collapsed ? <IconPlus size={16} aria-hidden /> : t("addAccount")}
        </Link>
      </Button>
    </aside>
  );
}
