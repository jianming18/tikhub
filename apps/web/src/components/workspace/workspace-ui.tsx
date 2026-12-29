"use client";

import {
  IconAlertTriangle,
  IconBrandTiktok,
  IconBrandYoutube,
  IconCheck,
  IconClock,
  IconProgress,
  IconReceipt,
  IconX,
} from "@tabler/icons-react";
import {
  ERROR_CODES,
  type PaginationMeta,
  type Platform,
  type PublishStatus,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { PageHeader } from "@/components/shadcn/sections";
import { Skeleton } from "@/components/shadcn/skeleton";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { cn } from "@/lib/cn";
import { useDevSession } from "@/lib/dev-session";
import { useLoginHref } from "@/lib/use-login-href";
import type { WorkspaceError } from "@/lib/workspace-api";

export function WorkspaceScreen({
  page,
  headingInContent,
  children,
}: {
  page: "accounts" | "calendar" | "media" | "publish" | "settings";
  headingInContent?: boolean;
  children: ReactNode;
}) {
  const { userId } = useDevSession();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {(!headingInContent || !userId) && <WorkspaceHeading page={page} />}
      {!userId ? (
        <BusinessError error={ERROR_CODES.UNAUTHORIZED} />
      ) : (
        <div className="flex min-w-0 flex-col gap-2" key={userId}>
          {children}
        </div>
      )}
    </div>
  );
}

function WorkspaceHeading({
  page,
}: {
  page: "accounts" | "calendar" | "media" | "publish" | "settings";
}) {
  const t = useTranslations("Workspace");
  return (
    <PageHeader
      title={t(`${page}.title`)}
      description={t(`${page}.description`)}
    />
  );
}

export function BusinessError({
  title,
  error,
  retry,
}: {
  title?: string;
  error?: WorkspaceError;
  retry?: () => void;
}) {
  const t = useTranslations("Business");
  const loginHref = useLoginHref();
  if (!error) return null;
  const needsSignIn = error === ERROR_CODES.UNAUTHORIZED;
  const message = t.has(`errors.${error}`)
    ? t(`errors.${error}`)
    : t("errors.INTERNAL_ERROR");
  return (
    <div className="flex min-w-0 flex-col items-center gap-1 text-center text-sm">
      {title && <div className="font-semibold text-foreground">{title}</div>}
      {message !== title && <div>{message}</div>}
      {(needsSignIn || retry) && (
        <div className="flex min-w-0 items-center flex-wrap justify-center gap-2">
          {needsSignIn && (
            <Link
              className="m-0 text-sm cursor-pointer text-foreground underline"
              href={loginHref}
            >
              {t("signIn")}
            </Link>
          )}
          {retry && (
            <Button size="sm" variant="outline" onClick={retry}>
              {t("retry")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function BusinessLoading() {
  const t = useTranslations("Business");
  return (
    <div
      className="flex min-w-0 flex-col gap-2 py-3"
      role="status"
      aria-label={t("loading")}
    >
      <Skeleton style={{ height: 16, width: "38%" }} />
      <Skeleton style={{ height: 12 }} />
      <Skeleton style={{ height: 12, width: "72%" }} />
    </div>
  );
}

export function BusinessNotice({ children }: { children: ReactNode }) {
  return (
    <div className="text-sm text-muted-foreground" role="status">
      {children}
    </div>
  );
}

const statusIcons = {
  [publishStatusSchema.enum.draft]: null,
  [publishStatusSchema.enum.queued]: IconClock,
  [publishStatusSchema.enum.running]: IconProgress,
  [publishStatusSchema.enum.platform_accepted]: IconReceipt,
  [publishStatusSchema.enum.published]: IconCheck,
  [publishStatusSchema.enum.manual_review]: IconAlertTriangle,
  [publishStatusSchema.enum.failed]: IconX,
  [publishStatusSchema.enum.cancelled]: null,
} satisfies Record<PublishStatus, typeof IconClock | null>;

export function PublishStatusBadge({
  status,
  ...props
}: BadgeProps & { status: PublishStatus }) {
  const Icon = statusIcons[status];
  return (
    <Badge style={props.style} className={props.className}>
      {Icon && <Icon size={13} aria-hidden />}
      {props.children}
    </Badge>
  );
}

export function PlatformBadge({
  platform,
  size = "sm",
}: {
  platform: Platform;
  size?: BadgeProps["size"];
}) {
  const t = useTranslations("Business");
  const isYoutube = platform === platformSchema.enum.youtube;
  const Icon = isYoutube ? IconBrandYoutube : IconBrandTiktok;
  return (
    <Badge className={size === "xs" ? "text-xs" : undefined}>
      <Icon size={13} aria-hidden="true" />
      {t(`platforms.${platform}`)}
    </Badge>
  );
}

type BadgeProps = {
  children: ReactNode;
  size?: string;
  className?: string;
  style?: React.CSSProperties;
};
type PaginationProps = {
  boundaries?: number;
  siblings?: number;
  className?: string;
  layout?: string;
  formatLabel?: (p: { page: number; totalPages: number }) => string;
};
function PageButtons({
  ref,
  total,
  value,
  onChange,
  getControlProps,
  getItemProps,
  siblings = 1,
  boundaries = 1,
  className,
  layout,
  formatLabel,
}: PaginationProps & {
  ref: React.Ref<HTMLDivElement>;
  total: number;
  value: number;
  onChange: (n: number) => void;
  getControlProps: (control: "previous" | "next") => { "aria-label": string };
  getItemProps: (page: number) => { "aria-label": string };
}) {
  const pages = new Set<number>();
  for (let i = 1; i <= Math.min(boundaries, total); i++) {
    pages.add(i);
    pages.add(total - i + 1);
  }
  for (
    let i = Math.max(1, value - siblings);
    i <= Math.min(total, value + siblings);
    i++
  )
    pages.add(i);
  const sorted = Array.from(pages).sort((a, b) => a - b);
  const compact = layout === "responsive";
  return (
    <div
      data-workspace-pagination
      ref={ref}
      className={cn("flex min-w-0 items-center gap-1", className)}
    >
      <Button
        size="sm"
        variant="outline"
        {...getControlProps("previous")}
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
      >
        ‹
      </Button>
      {sorted.map((page, i) => (
        <span
          key={page}
          className={
            compact && page !== value ? "hidden sm:inline-flex" : "inline-flex"
          }
        >
          {i > 0 && page - sorted[i - 1] > 1 && (
            <span aria-hidden className="px-1">
              …
            </span>
          )}
          <Button
            size="sm"
            variant={page === value ? "default" : "outline"}
            {...getItemProps(page)}
            aria-current={page === value ? "page" : undefined}
            onClick={() => {
              if (page !== value) onChange(page);
            }}
          >
            {compact && page === value && formatLabel ? (
              <>
                <span className="sm:hidden">
                  {formatLabel({ page, totalPages: total })}
                </span>
                <span className="hidden sm:inline">{page}</span>
              </>
            ) : (
              page
            )}
          </Button>
        </span>
      ))}
      <Button
        size="sm"
        variant="outline"
        {...getControlProps("next")}
        disabled={value >= total}
        onClick={() => onChange(value + 1)}
      >
        ›
      </Button>
    </div>
  );
}
export function WorkspacePagination({
  total = 0,
  value,
  onChange,
  scope,
  ...props
}: PaginationProps & {
  total?: number;
  value: number;
  onChange: (page: number) => void;
  scope?: string;
}) {
  const t = useTranslations("Business");
  const root = useRef<HTMLDivElement>(null);
  const pending = useRef<number | null>(null);
  // 翻页期间控件可能卸载，或在到达首尾页时禁用。用户已经移走焦点时不抢回。
  useEffect(() => {
    if (!total || pending.current === null) return;
    const target = pending.current;
    pending.current = null;
    const active = document.activeElement;
    if (
      value === target &&
      (active === document.body ||
        (root.current?.contains(active) && active?.matches(":disabled")))
    )
      root.current
        ?.querySelector<HTMLButtonElement>('[aria-current="page"]')
        ?.focus();
  }, [value, total]);
  if (total < 2) return null;
  const label = (text: string) =>
    scope ? t("scopedPage", { scope, label: text }) : text;
  return (
    <PageButtons
      {...props}
      ref={root}
      total={total}
      value={value}
      onChange={(next) => {
        if (root.current?.contains(document.activeElement))
          pending.current = next;
        onChange(next);
      }}
      getControlProps={(control) => ({
        "aria-label": label(t(`pagination.${control}`)),
      })}
      getItemProps={(page) => ({ "aria-label": label(t("page", { page })) })}
    />
  );
}

export function WorkspacePages({
  responsive = false,
  pagination,
  onChange,
}: {
  responsive?: boolean;
  pagination?: PaginationMeta;
  onChange: (page: number) => void;
}) {
  const t = useTranslations("Business");
  if (!pagination || pagination.totalPages < 2) return null;
  return (
    <WorkspacePagination
      layout={responsive ? "responsive" : "default"}
      formatLabel={({ page, totalPages }) =>
        t("pageCount", { page, totalPages })
      }
      value={Math.min(pagination.page, pagination.totalPages)}
      total={pagination.totalPages}
      onChange={onChange}
    />
  );
}

export function WorkspaceConfirm({
  title,
  body,
  confirm,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  title: string;
  body: string;
  confirm: string;
  busy: boolean;
  error?: WorkspaceError;
  onClose: () => void;
  onConfirm: () => void;
}) {
  useOverlayFocus();
  const common = useTranslations("Business");
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <OverlayPanel
      initialFocusRef={cancelRef}
      closeLabel={common("close")}
      showCloseButton={!busy}
      open
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
      dismissOnEscape={!busy}
      dismissOnOutside={!busy}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="m-0 text-sm" style={{ overflowWrap: "anywhere" }}>
          {body}
        </div>
        <BusinessError error={error} />
        <div className="flex min-w-0 items-center flex-wrap justify-end gap-2">
          <Button
            ref={cancelRef}
            variant="outline"
            disabled={busy}
            onClick={onClose}
          >
            {common("back")}
          </Button>
          <Button aria-busy={busy} disabled={!!busy} onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      </div>
    </OverlayPanel>
  );
}
