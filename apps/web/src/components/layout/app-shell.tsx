"use client";

import {
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconLoader,
} from "@tabler/icons-react";
import { authSuccessSchema, userRoleSchema } from "@tikhub/shared";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/shadcn/dialog";
import { Skeleton } from "@/components/shadcn/skeleton";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { fetchApi, jsonPost } from "@/lib/api-fetch";
import { classifyFetchError, reportClientError } from "@/lib/client-errors";
import { cn } from "@/lib/cn";
import { useDevSession } from "@/lib/dev-session";
import type { WorkspaceError } from "@/lib/workspace-api";
import { useDisclosure } from "@/lib/workspace-hooks";
import { AnalyticsExport } from "../overview/analytics-export";
import { Brand } from "./brand";
import { CommandPalette } from "./command-palette";
import { ForbiddenView } from "./forbidden-view";
import { navigationGroups } from "./navigation";

import { Sidebar } from "./sidebar";
import { SidebarStatus } from "./sidebar-status";
import { SiteNotices } from "./site-notices";

export function AppShell({ children }: { children: ReactNode }) {
  const t = useTranslations("Shell");
  const pathname = usePathname();
  const analytics =
    useSearchParams().get("view") === "analytics" && pathname === "/overview";
  const settings = pathname === "/settings";
  const personal = useTranslations("PersonalSettings");
  const adminPage = pathname === "/admin";
  const dashboard = useTranslations();
  const media = pathname === "/media";
  const mediaText = useTranslations("Media");
  const publish = useTranslations("Publish");
  const a = useTranslations("Analytics");
  const overview = !analytics && pathname === "/overview";
  const page = [...navigationGroups.workspace, ...navigationGroups.system].find(
    (item) => item.href === pathname,
  );
  const [compact, sidebar] = useDisclosure();
  const { role, userId } = useDevSession();
  const PageTitle = userId ? "h1" : "p";
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<WorkspaceError>();

  async function signOut() {
    setSigningOut(true);
    setSignOutError(undefined);
    try {
      const result = await fetchApi(
        "/api/auth/sign-out",
        authSuccessSchema,
        jsonPost({}),
      );
      if (!result.ok) {
        reportClientError("INVALID_RESPONSE");
        setSignOutError(result.error.code);
        setSigningOut(false);
        return;
      }
      window.location.replace("/login");
    } catch (error) {
      const code = classifyFetchError(error);
      if (code) reportClientError(code);
      setSignOutError("NETWORK");
      setSigningOut(false);
    }
  }
  const forbidden =
    (pathname === "/admin" || pathname.startsWith("/admin/")) &&
    role !== userRoleSchema.enum.admin;

  return (
    <div
      className={cn(
        "min-h-dvh bg-canvas text-foreground [--app-shell-header-offset:3rem]",
        media && "[--app-shell-header-offset:4rem]",
        compact ? "[--sidebar-width:4rem]" : "[--sidebar-width:12.5rem]",
      )}
    >
      <header className="sticky top-0 z-40 ml-[var(--sidebar-width)] h-[var(--app-shell-header-offset)] border-0 border-b border-solid border-border bg-sidebar">
        <div className="h-full gap-2 justify-between flex min-w-0 items-center mx-6">
          <div className="gap-2 flex min-w-0 items-center">
            {pathname === "/publish" && (
              <PageTitle className="font-semibold truncate m-0 text-sm">
                {publish("pageHeading")}
              </PageTitle>
            )}
            {media && (
              <div className="min-w-0 gap-3 flex min-w-0 items-center">
                <PageTitle
                  className="font-semibold truncate m-0 text-sm"
                  style={{ flexShrink: 0 }}
                >
                  {mediaText("heading")}
                </PageTitle>
                <div id="media-count" />
                <div id="media-search" style={{ minWidth: 0 }} />
              </div>
            )}
            {settings && (
              <PageTitle className="font-semibold truncate m-0 text-sm">
                <span>{personal("heading")}</span>
                <span className="hidden">{t("nav.settings")}</span>
              </PageTitle>
            )}
            {adminPage && !forbidden && (
              <p className="font-semibold truncate m-0 text-sm">
                {dashboard("AdminInsights.dashboard.console")}
              </p>
            )}
            {page &&
              !adminPage &&
              !settings &&
              !media &&
              pathname !== "/publish" && (
                <p className="font-semibold truncate m-0 text-sm">
                  {analytics || overview ? (
                    <>
                      <span>{analytics ? a("title") : t("dashboard")}</span>
                      <span className="hidden">
                        {t(analytics ? "nav.analytics" : "nav.overview")}
                      </span>
                    </>
                  ) : (
                    t(`nav.${page.key}`)
                  )}
                </p>
              )}
          </div>
          <div className="gap-3 flex min-w-0 items-center shrink-0">
            {media && <div id="media-tools" />}
            {pathname === "/accounts" && <div id="account-tools" />}
            {adminPage && !forbidden && <div id="admin-tools" />}
            {analytics && <AnalyticsExport />}
            <CommandPalette
              role={role}
              compact={compact}
              toggleSidebar={sidebar.toggle}
            />
            {overview && (
              <Button size="sm" asChild className="text-xs">
                <Link href="/publish">{t("newVideo")}</Link>
              </Button>
            )}
            <AccountMenu
              compact={compact}
              toggleSidebar={sidebar.toggle}
              signOut={signOut}
              signingOut={signingOut}
              signOutError={signOutError}
              clearSignOutError={() => setSignOutError(undefined)}
            />
          </div>
        </div>
      </header>

      <aside
        id="desktop-navigation"
        className={cn(
          "scrollbar-none fixed inset-y-0 left-0 flex w-[var(--sidebar-width)] flex-col overflow-y-auto overscroll-contain border-0 border-r border-solid border-border bg-sidebar py-4",
          compact ? "px-2" : "px-[11px]",
        )}
      >
        <div className="gap-4 justify-between flex min-w-0 flex-col flex-1">
          <div className="gap-4 flex min-w-0 flex-col">
            <Brand compact={compact} />
            <Sidebar compact={compact} />
          </div>
          {!compact && <SidebarStatus />}
        </div>
      </aside>
      <main className="ml-[var(--sidebar-width)] flex min-h-[calc(100dvh-var(--app-shell-header-offset))] min-w-0 flex-col p-6">
        <div className="flex min-w-0 flex-1 flex-col">
          <SiteNotices>{forbidden ? <ForbiddenView /> : children}</SiteNotices>
        </div>
      </main>
    </div>
  );
}

function AccountMenu({
  compact,
  toggleSidebar,
  signOut,
  signingOut,
  signOutError,
  clearSignOutError,
}: {
  compact: boolean;
  toggleSidebar: () => void;
  signOut: () => void;
  signingOut: boolean;
  signOutError?: WorkspaceError;
  clearSignOutError: () => void;
}) {
  const { role, user, profileError } = useDevSession();
  const t = useTranslations("Shell");
  const business = useTranslations("Business");
  if (!role) return null;
  if (!user && !profileError)
    return (
      <Skeleton
        className="w-[26px] h-[26px] rounded-full"
        role="status"
        aria-label={t("loadingProfile")}
      />
    );
  const signOutMessage = signOutError
    ? business.has(`errors.${signOutError}`)
      ? business(`errors.${signOutError}`)
      : business("errors.INTERNAL_ERROR")
    : undefined;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) clearSignOutError();
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className="cursor-pointer border-0 bg-transparent p-0 text-left text-foreground disabled:cursor-not-allowed disabled:opacity-50 rounded-control p-1 hover:bg-selected"
          aria-label={t("profileMenu")}
        >
          <div className="gap-2 flex min-w-0 items-center">
            <p
              className="max-w-[145px] font-medium truncate m-0 text-xs"
              title={user?.name}
            >
              {user?.name}
            </p>
          </div>
        </button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        className="max-w-[min(20rem,90vw)] grid w-80 gap-1"
        style={{ overflowWrap: "anywhere" }}
      >
        <DialogTitle className="sr-only">{t("profileMenu")}</DialogTitle>
        <div className="gap-3 flex min-w-0 flex-col">
          <p className="font-semibold m-0 text-sm">
            {user && `${user.name} · `}
            {t(`roles.${role}`)}
          </p>
          <div className="gap-2 flex min-w-0 flex-wrap items-center">
            <Button
              size="icon"
              variant="ghost"
              className="size-[36px]"
              onClick={toggleSidebar}
              aria-expanded={!compact}
              aria-controls="desktop-navigation"
              aria-label={compact ? t("expandSidebar") : t("collapseSidebar")}
              title={compact ? t("expandSidebar") : t("collapseSidebar")}
            >
              {compact ? (
                <IconLayoutSidebarLeftExpand size={20} />
              ) : (
                <IconLayoutSidebarLeftCollapse size={20} />
              )}
            </Button>
          </div>
          <Button
            disabled={signingOut}
            aria-busy={signingOut}
            size="sm"
            variant="outline"
            className="text-xs"
            onClick={signOut}
          >
            {signingOut && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {t("signOut")}
          </Button>
          {signOutMessage && (
            <div role="alert">
              <BusinessError title={signOutMessage} error={signOutError} />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
