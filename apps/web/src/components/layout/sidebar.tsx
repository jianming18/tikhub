"use client";

import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import {
  accountListSchema,
  aiSettingsSchema,
  mediaListItemSchema,
  paginatedDataSchema,
  userRoleSchema,
} from "@tikhub/shared";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Hint } from "@/components/shadcn/workspace-elements";
import { cn } from "@/lib/cn";
import { useDevSession } from "@/lib/dev-session";
import { prefetchWorkspaceQuery } from "@/lib/workspace-api";
import { navigationGroups } from "./navigation";

const mediaPageSchema = paginatedDataSchema(mediaListItemSchema);

function prefetchSidebarEntry(queryClient: QueryClient, href: string) {
  switch (href) {
    case "/accounts":
    case "/calendar":
      prefetchWorkspaceQuery(queryClient, "/api/accounts", accountListSchema);
      return;
    case "/publish":
      prefetchWorkspaceQuery(queryClient, "/api/accounts", accountListSchema);
      prefetchWorkspaceQuery(
        queryClient,
        "/api/ai/availability",
        aiSettingsSchema,
      );
      return;
    case "/media":
      prefetchWorkspaceQuery(queryClient, "/api/media?page=1", mediaPageSchema);
      return;
  }
}

export function Sidebar({
  close,
  compact,
}: {
  compact?: boolean;
  close?: () => void;
}) {
  const t = useTranslations("Shell");
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const analytics =
    useSearchParams().get("view") === "analytics" && pathname === "/overview";
  const { role } = useDevSession();
  return (
    <nav
      className="gap-[4px] flex min-w-0 flex-col"
      aria-label={t("navigation")}
    >
      {(["workspace", "system"] as const).map((group) => (
        <div className="gap-[4px] flex min-w-0 flex-col" key={group}>
          {navigationGroups[group].map(
            ({ href, key, icon: Icon, ...entry }) => {
              if ("adminOnly" in entry && role !== userRoleSchema.enum.admin)
                return null;
              const active = analytics
                ? key === "analytics"
                : pathname === href || pathname.startsWith(`${href}/`);
              const label = t(`nav.${key}`);
              const prefetchData = () =>
                prefetchSidebarEntry(queryClient, href);
              const item = (
                <Link
                  key={href}
                  href={href}
                  prefetch={true}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  onClick={close}
                  onMouseEnter={prefetchData}
                  onFocus={prefetchData}
                  className={cn(
                    "relative flex min-h-10 items-center gap-2 rounded-control px-2 text-[13px] font-semibold text-foreground no-underline hover:bg-selected focus-visible:bg-selected aria-[current=page]:bg-selected aria-[current=page]:before:absolute aria-[current=page]:before:left-0 aria-[current=page]:before:h-5 aria-[current=page]:before:w-[3px] aria-[current=page]:before:bg-foreground aria-[current=page]:before:content-['']",
                    compact && "justify-center",
                  )}
                >
                  <Icon size={18} stroke={1.7} aria-hidden />
                  {!compact && label}
                </Link>
              );
              return compact ? (
                <Hint key={href} label={label} position="right">
                  {item}
                </Hint>
              ) : (
                item
              );
            },
          )}
        </div>
      ))}
    </nav>
  );
}
