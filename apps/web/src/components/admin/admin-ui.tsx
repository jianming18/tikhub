"use client";

import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import {
  ERROR_CODES,
  type PaginationMeta,
  paginatedDataSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import {
  Children,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { z } from "zod";
import { Button } from "@/components/shadcn/button";
import { SelectField } from "@/components/shadcn/editor-fields";
import { EmptyState, SectionCard } from "@/components/shadcn/sections";
import { Skeleton } from "@/components/shadcn/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/shadcn/table";
import { TableViewport } from "@/components/shadcn/workspace-elements";
import {
  BusinessError,
  BusinessLoading,
  BusinessNotice,
  WorkspaceConfirm,
  WorkspacePages,
} from "@/components/workspace/workspace-ui";
import { reportClientError } from "@/lib/client-errors";
import { useWorkspaceAction, useWorkspaceQuery } from "@/lib/workspace-api";
import { useDebouncedValue } from "@/lib/workspace-hooks";

export function AdminAttributes({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="m-0 text-sm tabular-nums [overflow-wrap:anywhere] [&>div+div]:border-t [&>div+div]:border-solid [&>div+div]:border-border [&>div]:flex [&>div]:flex-wrap [&>div]:items-baseline [&>div]:gap-2.5 [&>div]:py-2.5 [&_dd]:m-0 [&_dd]:ms-auto [&_dd]:text-end [&_dt]:text-muted-foreground">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AdminSection({
  title,
  action,
  toggle,
  total,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  toggle?: ReactNode;
  total?: number;
  className?: string;
  children: ReactNode;
}) {
  const monitor = useTranslations("AdminInsights.monitor");
  return (
    <SectionCard
      className={className}
      data-admin-section
      toggle={
        total === undefined ? (
          toggle
        ) : (
          <div className="m-0 text-xs text-muted-foreground" role="status">
            {monitor("records", { count: total })}
          </div>
        )
      }
      title={title}
      actions={action}
    >
      {children}
    </SectionCard>
  );
}

// 原行被刷新或删除时，浮层无法归还焦点。只在焦点丢失时回到所属结果区。
export function useAdminDetailFocus(opened: boolean) {
  useLayoutEffect(() => {
    if (!opened) return;
    const trigger = document.activeElement;
    const region = trigger?.closest<HTMLElement>('[role="region"]');
    if (!trigger || !region) return;
    return () => {
      requestAnimationFrame(() => {
        if (
          region.isConnected &&
          !trigger.isConnected &&
          document.activeElement === document.body
        )
          region.focus({ preventScroll: true });
      });
    };
  }, [opened]);
}

type TableQuery = Pick<
  ReturnType<typeof useWorkspaceQuery>,
  "loading" | "error" | "reload"
>;
type TableColumnMeta = {
  header?: ReactNode;
  sort?: "ascending" | "descending" | "none";
};
export function AdminTable({
  filters,
  query,
  empty,
  reset,
  columns,
  columnMeta,
  numeric = [],
  centered = [],
  stacked,
  fill,
  label,
  children,
}: {
  filters?: ReactNode;
  query?: TableQuery;
  empty?: string;
  reset?: () => void;
  columns: string[];
  columnMeta?: (TableColumnMeta | undefined)[];
  numeric?: number[];
  centered?: number[];
  stacked?: "nodes" | "alerts";
  fill?: boolean;
  label: string;
  children: ReactNode;
}) {
  const t = useTranslations("Admin");
  const business = useTranslations("Business");
  const placeholder =
    query && (query.loading || query.error || !Children.count(children));
  const viewport = useRef<HTMLDivElement>(null);
  const leftButton = useRef<HTMLButtonElement>(null);
  const rightButton = useRef<HTMLButtonElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const element = viewport.current;
    const content = table.current;
    if (!element || !content) return;
    function measure() {
      if (!element) return;
      const left = element.scrollLeft > 1;
      const right =
        element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      if (!left && leftButton.current === document.activeElement)
        (right ? rightButton.current : element)?.focus({ preventScroll: true });
      if (!right && rightButton.current === document.activeElement)
        (left ? leftButton.current : element)?.focus({ preventScroll: true });
      setEdges((previous) =>
        previous.left === left && previous.right === right
          ? previous
          : { left, right },
      );
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(content);
    element.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, []);
  function refreshTable(action: () => void) {
    viewport.current?.focus({ preventScroll: true });
    action();
  }
  function move(direction: number) {
    const element = viewport.current;
    if (element)
      element.scrollBy({ left: direction * element.clientWidth * 0.8 });
  }
  return (
    <div
      className={fill ? "flex min-h-0 flex-1 flex-col" : undefined}
      style={{ minWidth: 0, contain: "inline-size" }}
    >
      {(filters || edges.left || edges.right) && (
        <div className="flex min-w-0 items-center flex-wrap gap-3 mb-2">
          {filters}
          {(edges.left || edges.right) && (
            <div className="flex min-w-0 items-center gap-2 ml-auto">
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("scrollLeft")}
                ref={leftButton}
                disabled={!edges.left}
                onClick={() => move(-1)}
              >
                <IconChevronLeft size={16} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={t("scrollRight")}
                ref={rightButton}
                disabled={!edges.right}
                onClick={() => move(1)}
              >
                <IconChevronRight size={16} />
              </Button>
            </div>
          )}
        </div>
      )}
      <div className={fill ? "relative min-h-[16rem] flex-1" : undefined}>
        <TableViewport
          ref={viewport}
          minWidth={stacked ? 0 : 720}
          className={
            fill
              ? "absolute inset-0 [scrollbar-width:thin] [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-[2]"
              : undefined
          }
          tabIndex={0}
          role="region"
          aria-label={label}
        >
          <Table
            className="text-sm tabular-nums [--table-border-color:var(--color-border)] [--table-hover-color:var(--color-selected)] [&_tbody_td]:h-[3.25rem] [&_tbody_td]:px-4 [&_tbody_td]:py-2.5 [&_tbody_td]:align-middle [&_thead_th]:h-10 [&_thead_th]:bg-muted [&_thead_th]:px-4 [&_thead_th]:py-2.5 [&_thead_th]:text-xs [&_thead_th]:font-semibold [&_thead_th]:text-muted-foreground max-[47.99375em]:data-[stacked=alerts]:[&_tbody_td:not([colspan])]:leading-[1.45] max-[47.99375em]:data-[stacked=alerts]:[&_tbody_td:nth-of-type(n+4)]:col-span-1 max-[47.99375em]:data-[stacked=alerts]:[&_tbody_tr]:gap-y-1 max-[47.99375em]:data-[stacked=alerts]:[&_tbody_tr]:py-2.5 max-[47.99375em]:data-[stacked=nodes]:[&_tbody_td:nth-of-type(-n+2):not([colspan])]:col-span-1 max-[47.99375em]:data-[stacked]:block max-[47.99375em]:data-[stacked]:w-full max-[47.99375em]:data-[stacked]:min-w-0 max-[47.99375em]:data-[stacked]:[&_tbody]:block max-[47.99375em]:data-[stacked]:[&_tbody_td]:col-span-full max-[47.99375em]:data-[stacked]:[&_tbody_td:not([colspan])]:block max-[47.99375em]:data-[stacked]:[&_tbody_td:not([colspan])]:h-auto max-[47.99375em]:data-[stacked]:[&_tbody_td:not([colspan])]:min-w-0 max-[47.99375em]:data-[stacked]:[&_tbody_td:not([colspan])]:p-0 max-[47.99375em]:data-[stacked]:[&_tbody_td:not([colspan])]:text-start max-[47.99375em]:data-[stacked]:[&_tbody_td:not([colspan])]:[overflow-wrap:anywhere] max-[47.99375em]:data-[stacked]:[&_tbody_tr]:grid max-[47.99375em]:data-[stacked]:[&_tbody_tr]:h-auto max-[47.99375em]:data-[stacked]:[&_tbody_tr]:grid-cols-2 max-[47.99375em]:data-[stacked]:[&_tbody_tr]:items-start max-[47.99375em]:data-[stacked]:[&_tbody_tr]:gap-2.5 max-[47.99375em]:data-[stacked]:[&_tbody_tr]:py-3 max-[47.99375em]:data-[stacked]:[&_thead]:absolute max-[47.99375em]:data-[stacked]:[&_thead]:size-px max-[47.99375em]:data-[stacked]:[&_thead]:overflow-hidden max-[47.99375em]:data-[stacked]:[&_thead]:[clip-path:inset(50%)]"
            ref={table}
            data-stacked={stacked || undefined}
          >
            <TableHeader>
              <TableRow>
                {columns.map((column, index) => (
                  <TableHead
                    className={
                      centered.includes(index)
                        ? "text-center tabular-nums"
                        : numeric.includes(index)
                          ? "text-right tabular-nums"
                          : undefined
                    }
                    scope="col"
                    aria-sort={columnMeta?.[index]?.sort}
                    key={column}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {columnMeta?.[index]?.header ?? column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={query?.loading}>
              {query?.loading && !query.error ? (
                [1, 2, 3].map((row) => (
                  <TableRow
                    key={row}
                    aria-label={row === 1 ? business("loading") : undefined}
                  >
                    {columns.map((column) => (
                      <TableCell style={{ height: 50 }} key={column}>
                        <Skeleton
                          style={{
                            height: 12,
                            width: row === 2 ? "65%" : "85%",
                          }}
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : placeholder ? (
                <TableRow>
                  <TableCell
                    className="static h-40 max-w-none whitespace-normal text-start"
                    colSpan={columns.length}
                  >
                    <div
                      style={{ minHeight: 150 }}
                      className="sticky left-0 flex min-w-0 max-w-[min(100%,70vw)] flex-col justify-center gap-4 [overflow-wrap:anywhere]"
                    >
                      {query.error ? (
                        <AdminListState {...query} empty={false} />
                      ) : (
                        <>
                          <EmptyState>
                            {reset ? t("noMatch") : (empty ?? t("empty"))}
                          </EmptyState>
                          {reset && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => refreshTable(reset)}
                            >
                              {t("resetFilters")}
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                children
              )}
            </TableBody>
          </Table>
        </TableViewport>
      </div>
    </div>
  );
}

export function useAdminPolling(
  enabled: boolean,
  refresh: () => void,
  busy = false,
  intervalMs = 30_000,
) {
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      if (!document.hidden && !busyRef.current) refresh();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, refresh, intervalMs]);
}

export function useAdminSearch(input: string) {
  return useDebouncedValue(input.trim(), 250, true);
}

const pageSizes = [8, 20, 50];

export function useAdminPaging(filters: string) {
  const [pageSize, setPageSize] = useState(pageSizes[0]);
  const key = JSON.stringify([filters, pageSize]);
  const [paging, setPaging] = useState({ key, page: 1 });
  // 以已生效的筛选条件为准，避免防抖期间请求旧条件的第一页。
  const page = paging.key === key ? paging.page : 1;
  if (paging.key !== key) setPaging({ key, page });
  const setPage = useCallback(
    (page: number) => setPaging({ key, page }),
    [key],
  );
  return { page, setPage, pageSize, setPageSize };
}

export function useAdminList<T extends z.ZodType>(
  endpoint: string,
  item: T,
  filters: Record<string, string>,
  revision = 0,
) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(filters))
    if (value) search.set(key, value);
  const key = `${endpoint}?${search}`;
  const paging = useAdminPaging(key);
  const { page, setPage } = paging;
  search.set("page", String(page));
  search.set("pageSize", String(paging.pageSize));
  const schema = useMemo(() => paginatedDataSchema(item), [item]);
  const list = useWorkspaceQuery(`${endpoint}?${search}`, schema, revision);
  const total = list.data?.pagination.totalPages;
  useEffect(() => {
    if (total !== undefined && page > Math.max(1, total))
      setPage(Math.max(1, total));
  }, [setPage, page, total]);
  return { ...list, ...paging };
}

export function AdminListState({
  loading,
  error,
  empty,
}: Pick<ReturnType<typeof useWorkspaceQuery>, "loading" | "error"> & {
  empty: boolean;
}) {
  const t = useTranslations("Admin");
  if (error) return <BusinessError error={error} />;
  if (loading) return <BusinessLoading />;
  return empty ? <EmptyState>{t("empty")}</EmptyState> : null;
}

export { WorkspaceConfirm as AdminConfirm };

export function AdminPages({
  paging,
  pagination,
  loading,
}: {
  paging: ReturnType<typeof useAdminPaging>;
  pagination?: PaginationMeta;
  loading: boolean;
}) {
  const t = useTranslations("Business");
  const container = useRef<HTMLDivElement>(null);
  const [direction, setDirection] = useState<"previous" | "next">();
  useLayoutEffect(() => {
    if (!direction || loading) return;
    const root = container.current;
    if (root && document.activeElement === root) {
      const current = root.querySelector<HTMLButtonElement>(
        '[aria-current="page"]',
      );
      const controls = Array.from(
        root.querySelectorAll<HTMLButtonElement>("button:enabled"),
      ).filter((button) => button.offsetWidth);
      const fallback =
        direction === "previous" ? controls.at(0) : controls.at(-1);
      const table = root
        .closest("[data-admin-section]")
        ?.querySelector<HTMLElement>('[role="region"]');
      (current?.offsetWidth ? current : (fallback ?? table))?.focus();
    }
    setDirection(undefined);
  }, [direction, loading]);
  if (
    !direction &&
    paging.pageSize === pageSizes[0] &&
    !loading &&
    (!pagination || pagination.totalPages < 2)
  )
    return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <SelectField
        width="compact"
        aria-label={t("pageSize")}
        options={pageSizes.map((size) => ({
          value: String(size),
          label: t("perPage", { size }),
        }))}
        value={String(paging.pageSize)}
        onChange={(value) => {
          if (value) paging.setPageSize(Number(value));
        }}
      />
      <div
        style={{ flex: "1 1 9rem", minWidth: 0 }}
        ref={container}
        tabIndex={-1}
        aria-busy={loading}
      >
        {loading && direction ? (
          <Skeleton
            style={{ height: 26, width: 120 }}
            role="status"
            aria-label={t("loading")}
          />
        ) : (
          <WorkspacePages
            responsive
            pagination={pagination}
            onChange={(page) => {
              if (!pagination || page === pagination.page) return;
              container.current?.focus({ preventScroll: true });
              setDirection(page < pagination.page ? "previous" : "next");
              paging.setPage(page);
            }}
          />
        )}
      </div>
    </div>
  );
}

export function useAdminForm() {
  const action = useWorkspaceAction();
  const [invalid, setInvalid] = useState(false);
  const [notice, setNotice] = useState<string>();

  function reset() {
    action.clear();
    setNotice(undefined);
    setInvalid(false);
  }

  function submit<T extends z.ZodType>(
    schema: T,
    values: unknown,
    run: (input: z.output<T>) => Promise<string | undefined>,
  ) {
    action.clear();
    setNotice(undefined);
    const input = schema.safeParse(values);
    setInvalid(!input.success);
    if (!input.success) {
      reportClientError("VALIDATION", "admin");
      return;
    }
    void action.run(async () => setNotice(await run(input.data)));
  }

  return {
    ...action,
    error: action.error ?? (invalid ? ERROR_CODES.VALIDATION_ERROR : undefined),
    notice,
    reset,
    submit,
  };
}

export function AdminFeedback({
  error,
  notice,
}: {
  error?: ReturnType<typeof useWorkspaceAction>["error"];
  notice?: string;
}) {
  return (
    <>
      <BusinessError error={error} />
      {!error && notice && <BusinessNotice>{notice}</BusinessNotice>}
    </>
  );
}

export function formatAdminDate(
  value: string | null,
  locale: string,
  timeZone = "UTC",
) {
  return value
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone,
      }).format(new Date(value))
    : "—";
}
