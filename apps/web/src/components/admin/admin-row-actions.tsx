"use client";

import { IconDots, IconLock, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef } from "react";
import { Button } from "@/components/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/shadcn/dropdown-menu";

type Action = { label: string; icon: ReactNode; run: () => void };

export function AdminRowActions({
  name,
  primary,
  actions,
  protection,
  onDelete,
  pending,
  loading,
}: {
  name: string;
  primary?: { edit?: boolean; label: string; run: () => void };
  actions: Action[];
  protection?: string;
  onDelete: () => void;
  pending: boolean;
  loading?: boolean;
}) {
  const t = useTranslations("Admin");
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingAction = useRef<(() => void) | null>(null);
  function select(run: () => void) {
    pendingAction.current = run;
  }
  return (
    <div className="flex min-w-0 items-center justify-end gap-[4px]">
      {primary && (
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={primary.run}
        >
          {primary.label}
        </Button>
      )}
      {actions.length === 0 && protection ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" aria-label={protection}>
              <IconLock size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-64 p-2">
            <DropdownMenuLabel className="px-1.5 py-1 text-foreground">
              {name}
            </DropdownMenuLabel>
            <div className="px-1.5 pb-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {protection}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-busy={loading}
              disabled={pending || !!loading}
              ref={trigger}
              aria-label={t("moreFor", { name })}
            >
              <IconDots size={18} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-64"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus({ preventScroll: true });
              const run = pendingAction.current;
              pendingAction.current = null;
              run?.();
            }}
          >
            <DropdownMenuLabel>{name}</DropdownMenuLabel>
            {actions.map((action) => (
              <DropdownMenuItem
                key={action.label}
                disabled={pending}
                onSelect={() => select(action.run)}
              >
                {action.icon}
                {action.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {protection ? (
              <DropdownMenuLabel>{protection}</DropdownMenuLabel>
            ) : (
              <DropdownMenuItem
                disabled={pending}
                onSelect={() => select(onDelete)}
              >
                <IconTrash size={16} />
                {t("delete")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
