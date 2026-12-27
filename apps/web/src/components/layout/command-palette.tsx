"use client";

import {
  IconCalendar,
  IconChartBar,
  IconDatabase,
  IconFileText,
  IconLayoutGrid,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconPhoto,
  IconSearch,
  IconSend,
  IconSettings,
  IconUser,
  IconUsersGroup,
} from "@tabler/icons-react";
import { userRoleSchema } from "@tikhub/shared";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/shadcn/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/shadcn/command";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";

export function CommandPalette({
  role,
  compact,
  toggleSidebar,
}: {
  role: string | null | undefined;
  compact: boolean;
  toggleSidebar: () => void;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const t = useTranslations("Shell");
  const isAdmin = role === userRoleSchema.enum.admin;
  useOverlayFocus(open);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function navigate(href: string) {
    setOpen(false);
    router.push(href);
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="hidden h-[29px] gap-2 px-2.5 text-xs font-normal text-muted-foreground hover:text-foreground sm:inline-flex"
        aria-label={t("commandPalette.trigger")}
        aria-keyshortcuts="Meta+K Control+K"
      >
        <IconSearch size={14} aria-hidden />
        <span>{t("commandPalette.trigger")}</span>
        <kbd className="rounded-[4px] border border-solid border-border bg-canvas px-1 py-0.5 font-sans text-[10px] leading-none text-muted-foreground">
          ⌘K
        </kbd>
      </Button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={t("commandPalette.title")}
        description={t("commandPalette.description")}
      >
        <CommandInput placeholder={t("commandPalette.placeholder")} />
        <CommandList>
          <CommandEmpty>{t("commandPalette.empty")}</CommandEmpty>
          <CommandGroup heading={t("groups.workspace")}>
            <CommandItem
              value={`${t("nav.overview")} overview`}
              onSelect={() => navigate("/overview")}
            >
              <IconLayoutGrid size={16} aria-hidden />
              <span>{t("nav.overview")}</span>
            </CommandItem>
            <CommandItem
              value={`${t("nav.analytics")} analytics`}
              onSelect={() => navigate("/overview?view=analytics")}
            >
              <IconChartBar size={16} aria-hidden />
              <span>{t("nav.analytics")}</span>
            </CommandItem>
            <CommandItem
              value={`${t("nav.publish")} publish`}
              onSelect={() => navigate("/publish")}
            >
              <IconSend size={16} aria-hidden />
              <span>{t("nav.publish")}</span>
            </CommandItem>
            <CommandItem
              value={`${t("commandPalette.publishCalendar")} calendar`}
              onSelect={() => navigate("/calendar")}
            >
              <IconCalendar size={16} aria-hidden />
              <span>{t("commandPalette.publishCalendar")}</span>
            </CommandItem>
            <CommandItem
              value={`${t("nav.media")} media`}
              onSelect={() => navigate("/media")}
            >
              <IconPhoto size={16} aria-hidden />
              <span>{t("nav.media")}</span>
            </CommandItem>
            <CommandItem
              value={`${t("nav.accounts")} accounts`}
              onSelect={() => navigate("/accounts")}
            >
              <IconUsersGroup size={16} aria-hidden />
              <span>{t("nav.accounts")}</span>
            </CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading={t("nav.settings")}>
            <CommandItem
              value={`${t("commandPalette.settingsProfile")} profile`}
              onSelect={() => navigate("/settings")}
            >
              <IconUser size={16} aria-hidden />
              <span>{t("commandPalette.settingsProfile")}</span>
            </CommandItem>
          </CommandGroup>
          {isAdmin && (
            <>
              <CommandSeparator />
              <CommandGroup heading={t("nav.admin")}>
                <CommandItem
                  value={`${t("commandPalette.adminStorage")} storage`}
                  onSelect={() => navigate("/admin?tab=storage")}
                >
                  <IconDatabase size={16} aria-hidden />
                  <span>{t("commandPalette.adminStorage")}</span>
                </CommandItem>
                <CommandItem
                  value={`${t("commandPalette.adminUsers")} users`}
                  onSelect={() => navigate("/admin?tab=users")}
                >
                  <IconUsersGroup size={16} aria-hidden />
                  <span>{t("commandPalette.adminUsers")}</span>
                </CommandItem>
                <CommandItem
                  value={`${t("commandPalette.adminSettings")} settings`}
                  onSelect={() => navigate("/admin?tab=settings")}
                >
                  <IconSettings size={16} aria-hidden />
                  <span>{t("commandPalette.adminSettings")}</span>
                </CommandItem>
                <CommandItem
                  value={`${t("commandPalette.adminLogs")} logs`}
                  onSelect={() => navigate("/admin?tab=logs")}
                >
                  <IconFileText size={16} aria-hidden />
                  <span>{t("commandPalette.adminLogs")}</span>
                </CommandItem>
              </CommandGroup>
            </>
          )}
          <CommandSeparator />
          <CommandGroup heading={t("commandPalette.actions")}>
            <CommandItem
              value={`${compact ? t("expandSidebar") : t("collapseSidebar")} sidebar`}
              onSelect={() => {
                setOpen(false);
                toggleSidebar();
              }}
            >
              {compact ? (
                <IconLayoutSidebarLeftExpand size={16} aria-hidden />
              ) : (
                <IconLayoutSidebarLeftCollapse size={16} aria-hidden />
              )}
              <span>{compact ? t("expandSidebar") : t("collapseSidebar")}</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  );
}
