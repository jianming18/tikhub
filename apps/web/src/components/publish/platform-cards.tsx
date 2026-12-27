"use client";

import {
  IconBrandTiktok,
  IconBrandYoutube,
  IconCircleCheckFilled,
} from "@tabler/icons-react";
import {
  canSelectForPublishing,
  platformSchema,
  type SocialAccount,
} from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  AvatarFallback,
  AvatarImage,
  AvatarRoot,
} from "@/components/shadcn/avatar";
import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/cn";
import { type RowForm, togglePublishAccount } from "./publish-editor-model";

export function AccountAvatar({
  account,
  name,
}: {
  account: Pick<SocialAccount, "platform" | "avatarUrl" | "displayName">;
  name?: string;
}) {
  const display = name ?? account.displayName;
  const Icon =
    account.platform === platformSchema.enum.youtube
      ? IconBrandYoutube
      : IconBrandTiktok;
  return (
    <span className="relative inline-flex shrink-0">
      <AvatarRoot className="h-9 w-9 rounded-[8px] border border-solid border-border">
        <AvatarImage src={account.avatarUrl ?? undefined} alt={display} />
        <AvatarFallback className="rounded-[8px] text-xs font-semibold">
          {display.slice(0, 1).toUpperCase()}
        </AvatarFallback>
      </AvatarRoot>
      <span
        className="absolute -end-0.5 -bottom-0.5 grid h-4 w-4 place-items-center rounded-full border border-solid border-border bg-panel text-foreground"
        aria-hidden
      >
        <Icon size={10} />
      </span>
    </span>
  );
}

export function PlatformCards({
  accounts,
  form,
  onChange,
}: {
  accounts: SocialAccount[];
  form: RowForm;
  onChange: (form: RowForm) => void;
}) {
  const t = useTranslations("PublishCalendar");
  const publish = useTranslations("Publish");
  const common = useTranslations("Business");
  const accountLabels = useTranslations("Governance");

  function select(accountIds: string[]) {
    onChange({
      ...form,
      accountIds,
      edited: { ...form.edited, accounts: true },
    });
  }

  return (
    <aside
      aria-label={t("account")}
      className="flex w-full min-w-0 flex-col gap-2.5 rounded-panel border border-solid border-border bg-panel p-3 min-[75em]:self-stretch"
    >
      <div className="flex w-full items-center justify-between gap-2 px-1">
        <h2
          data-accounts
          tabIndex={-1}
          className="m-0 flex min-w-0 items-center gap-1.5 text-sm font-semibold"
        >
          <span className="truncate">{t("account")}</span>
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            {accounts.length}
          </span>
        </h2>
      </div>
      <div className="scrollbar-none flex max-h-[24rem] min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto overscroll-contain min-[75em]:max-h-none">
        {accounts.length === 0 && (
          <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
            {t("noAccounts")}
          </div>
        )}
        {accounts.map((account) => {
          const selected = form.accountIds.includes(account.id);
          const unavailable = !canSelectForPublishing(account);
          const name = account.profile.alias ?? account.displayName;
          const label = [
            name,
            `@${account.username}`,
            common(`platforms.${account.platform}`),
            account.paused
              ? accountLabels("paused")
              : unavailable && publish("unavailableAccount"),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={account.id}
              type="button"
              aria-pressed={selected}
              aria-disabled={unavailable && !selected}
              aria-label={label}
              onClick={() => {
                if (selected || !unavailable) {
                  select(
                    togglePublishAccount(form.accountIds, accounts, account),
                  );
                }
              }}
              className={cn(
                "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-control border border-solid border-transparent bg-transparent px-2 py-1.5 text-left text-inherit hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-focus aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent",
                selected && "border-primary/40 bg-muted font-semibold",
              )}
            >
              <AccountAvatar account={account} name={name} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm leading-tight">{name}</span>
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
              {selected && (
                <IconCircleCheckFilled
                  size={18}
                  className="shrink-0 text-primary"
                  aria-hidden
                />
              )}
            </button>
          );
        })}
      </div>
      <Button asChild variant="outline" className="mt-auto h-9 w-full">
        <Link href="/accounts" aria-label={t("addAccount")}>
          {t("addAccount")}
        </Link>
      </Button>
    </aside>
  );
}
