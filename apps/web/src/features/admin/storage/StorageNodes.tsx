"use client";

import {
  IconArrowDown,
  IconArrowsSort,
  IconArrowUp,
  IconEdit,
  IconPlugConnected,
  IconPlus,
  IconRefresh,
  IconSearch,
} from "@tabler/icons-react";
import {
  type AdminStorageNode,
  adminStorageNodeSchema,
  r2Limits,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { z } from "zod";
import { ActiveFilters } from "@/components/admin/admin-compact";
import { AdminRowActions } from "@/components/admin/admin-row-actions";
import {
  AdminConfirm,
  AdminSection,
  AdminTable,
  useAdminDetailFocus,
} from "@/components/admin/admin-ui";
import {
  NodeEditor,
  savedCheckLabel,
  testSavedNode,
} from "@/components/admin/node-editor";
import { NodeUsage, nodeUsageMetrics } from "@/components/admin/node-usage";
import {
  requestSync,
  SyncFeedback,
  type SyncResult,
  useStorageReturn,
} from "@/components/admin/storage-sync";
import { Button } from "@/components/shadcn/button";
import { SelectField } from "@/components/shadcn/editor-fields";
import { TableCell, TableRow } from "@/components/shadcn/table";
import { TooltipProvider } from "@/components/shadcn/tooltip";
import { TextField } from "@/components/shadcn/workspace-fields";
import {
  BusinessError,
  BusinessNotice,
  WorkspacePagination,
} from "@/components/workspace/workspace-ui";
import {
  useWorkspaceAction,
  type useWorkspaceQuery,
  workspaceRequest,
} from "@/lib/workspace-api";

export const storageNodesSchema = z.array(adminStorageNodeSchema);
const nodeStatuses = storageNodeStatusSchema.enum;
const NODES_PAGE_SIZE = 10;

type SortKey = "state" | "used" | "requests";
type NodeSort = { key: SortKey; dir: "asc" | "desc" };
type NodeEntry = {
  node: AdminStorageNode;
  metrics: ReturnType<typeof nodeUsageMetrics>;
};

function statePriority({ node, metrics }: NodeEntry): number {
  if (node.status !== nodeStatuses.disabled) {
    if (!node.fresh || metrics.activePause) return 0;
    if (metrics.warn || metrics.missingSecret) return 1;
  }
  if (node.status === nodeStatuses.active) return 2;
  if (node.status === nodeStatuses.readonly) return 3;
  return 4;
}

function requestPeakRatio(node: AdminStorageNode): number | null {
  const a = node.classA === null ? null : node.classA / r2Limits.a;
  const b = node.classB === null ? null : node.classB / r2Limits.b;
  if (a === null && b === null) return null;
  return Math.max(a ?? -1, b ?? -1);
}

function compareNodes(a: NodeEntry, b: NodeEntry, sort: NodeSort) {
  if (sort.key === "state") {
    const diff = statePriority(a) - statePriority(b);
    return sort.dir === "asc" ? diff : -diff;
  }
  const va =
    sort.key === "used"
      ? a.metrics.known
        ? a.metrics.amount
        : null
      : requestPeakRatio(a.node);
  const vb =
    sort.key === "used"
      ? b.metrics.known
        ? b.metrics.amount
        : null
      : requestPeakRatio(b.node);
  if (va === null && vb === null) return 0;
  if (va === null) return 1;
  if (vb === null) return -1;
  return sort.dir === "desc" ? vb - va : va - vb;
}

export function StorageNodes({
  query,
  onChange,
}: {
  query: ReturnType<typeof useWorkspaceQuery<typeof storageNodesSchema>>;
  onChange: () => void;
}) {
  const t = useTranslations("Admin.Storage");
  const admin = useTranslations("Admin");
  const locale = useLocale();
  const action = useWorkspaceAction();
  const calibration = useWorkspaceAction();
  const common = useTranslations("Business");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [sort, setSort] = useState<NodeSort | null>(null);
  const [page, setPage] = useState(1);
  const filtered = query.data
    ?.filter(
      (node) =>
        (!status || node.status === status) &&
        [node.name, node.bucket].some((field) =>
          field.toLowerCase().includes(search.trim().toLowerCase()),
        ),
    )
    .map((node) => ({ node, metrics: nodeUsageMetrics(node) }));
  const rows =
    filtered && sort
      ? [...filtered].sort((a, b) => compareNodes(a, b, sort))
      : filtered;
  const totalPages = Math.max(
    1,
    Math.ceil((rows?.length ?? 0) / NODES_PAGE_SIZE),
  );
  const safePage = Math.min(page, totalPages);
  const pagedRows = rows?.slice(
    (safePage - 1) * NODES_PAGE_SIZE,
    safePage * NODES_PAGE_SIZE,
  );
  const [editor, setEditor] = useState<AdminStorageNode | "new">();
  const [remove, setRemove] = useState<AdminStorageNode>();
  useAdminDetailFocus(!!editor || !!remove);
  const [testId, setTestId] = useState<string>();
  const [result, setResult] = useState<string | SyncResult[]>();
  const [notice, setNotice] = useState<"saved" | "recalibrated">();

  const firstSetup =
    query.data?.length === 0 && !query.error && !status && !search;
  const hasFilter = Boolean(status || search.trim());
  function toggleSort(key: SortKey) {
    const first: NodeSort["dir"] = key === "state" ? "asc" : "desc";
    const second: NodeSort["dir"] = key === "state" ? "desc" : "asc";
    setSort((current) => {
      if (current?.key !== key) return { key, dir: first };
      if (current.dir === first) return { key, dir: second };
      return null;
    });
    setPage(1);
  }
  const ariaSortFor = (key: SortKey) =>
    sort?.key === key
      ? sort.dir === "asc"
        ? "ascending"
        : "descending"
      : "none";
  const sortHeader = (key: SortKey, label: string) => (
    <button
      key={`${key}-sort`}
      type="button"
      onClick={() => toggleSort(key)}
      className="inline-flex cursor-pointer items-center gap-1 rounded-control border-0 bg-transparent p-0 text-xs font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span>{label}</span>
      {sort?.key === key ? (
        sort.dir === "asc" ? (
          <IconArrowUp size={14} aria-hidden />
        ) : (
          <IconArrowDown size={14} aria-hidden />
        )
      ) : (
        <IconArrowsSort size={14} aria-hidden />
      )}
    </button>
  );
  const eligible =
    query.data?.filter((n) => n.status !== nodeStatuses.disabled) ?? [];
  useStorageReturn(!!query.data, Array.isArray(result));
  const syncButton = useRef<HTMLButtonElement>(null);
  const [syncing, setSyncing] = useState(false);
  function sync(list: AdminStorageNode[], retry = false) {
    if (!list.length) return;
    void action.run(async () => {
      setNotice(undefined);
      setTestId(undefined);
      const trigger = document.activeElement;
      setSyncing(true);
      if (!retry) setResult(undefined);
      const results = await Promise.all(list.map(requestSync));
      setResult((current) =>
        retry && Array.isArray(current)
          ? current.map((row) => (row.id === results[0].id ? results[0] : row))
          : results,
      );
      setSyncing(false);
      query.reload();
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return;
        if (
          trigger instanceof HTMLButtonElement &&
          trigger.isConnected &&
          !trigger.disabled
        )
          trigger.focus();
        else syncButton.current?.focus();
      });
    });
  }
  function saved() {
    setTestId(undefined);
    setResult(undefined);
    setEditor(undefined);
    setRemove(undefined);
    setNotice("saved");
    onChange();
  }

  return (
    <AdminSection
      className="flex flex-1 flex-col [&>div]:flex-1"
      title={t("nodes")}
      total={rows?.length}
      action={
        <>
          {!firstSetup && (
            <>
              <TextField
                style={{ width: 200 }}
                id="storage-search"
                aria-label={t("search")}
                placeholder={t("search")}
                startIcon={<IconSearch size={16} />}
                value={search}
                onChange={(event) => {
                  setSearch(event.currentTarget.value);
                  setPage(1);
                }}
              />
              <SelectField
                width="compact"
                aria-label={t("filter")}
                placeholder={t("filter")}
                value={status}
                clearable
                clearLabel={common("clear")}
                onChange={(value) => {
                  setStatus(value);
                  setPage(1);
                }}
                options={storageNodeStatusSchema.options.map((value) => ({
                  value,
                  label: t(`nodeStatuses.${value}`),
                }))}
              />
              <Button
                variant="outline"
                aria-busy={syncing}
                disabled={
                  action.pending ||
                  calibration.pending ||
                  !eligible.length ||
                  !!syncing
                }
                ref={syncButton}
                onClick={() => sync(eligible)}
              >
                {t("syncAll")}
              </Button>
              <Button
                variant="outline"
                aria-busy={calibration.pending}
                disabled={
                  action.pending || !query.data?.length || !!calibration.pending
                }
                onClick={() => {
                  void calibration.run(async () => {
                    setNotice(undefined);
                    setTestId(undefined);
                    setResult(undefined);
                    await workspaceRequest(
                      "/api/admin/storage-nodes/recalibrate",
                      z.null(),
                      { method: "POST" },
                    );
                    setNotice("recalibrated");
                    onChange();
                  });
                }}
              >
                {t("recalibrate")}
              </Button>
            </>
          )}
          <Button
            disabled={action.pending || calibration.pending}
            onClick={() => {
              action.clear();
              setNotice(undefined);
              setTestId(undefined);
              setResult(undefined);
              setEditor("new");
            }}
          >
            {<IconPlus size={14} />}
            {t("add")}
          </Button>
        </>
      }
    >
      {query.data?.length && !eligible.length ? (
        <div className="m-0 text-sm text-muted-foreground">
          {t("allDisabled")}
        </div>
      ) : null}
      <BusinessError error={calibration.error} />
      {!remove && !testId && <BusinessError error={action.error} />}
      {Array.isArray(result) && (
        <SyncFeedback
          results={result}
          pending={action.pending}
          eligible={eligible}
          retry={(node) => sync([node], true)}
        />
      )}
      {notice && (
        <BusinessNotice>
          {notice === "saved" ? admin("updated") : t("recalibrated")}
        </BusinessNotice>
      )}
      {firstSetup ? (
        <div className="flex min-w-0 flex-col gap-[4px]">
          <div className="m-0 text-sm font-semibold">{admin("emptyNodes")}</div>
          <div className="m-0 text-sm">{t("prepare")}</div>
          <div className="m-0 text-sm text-muted-foreground">
            {t("connect")}
          </div>
        </div>
      ) : (
        <>
          <ActiveFilters
            values={[
              {
                id: "search",
                label: search.trim(),
                clear: () => {
                  setSearch("");
                  setPage(1);
                },
              },
              {
                id: "status",
                label: status ? t(`nodeStatuses.${status}`) : "",
                clear: () => {
                  setStatus(null);
                  setPage(1);
                },
              },
            ]}
            reset={
              hasFilter
                ? () => {
                    setStatus(null);
                    setSearch("");
                    setPage(1);
                  }
                : undefined
            }
          />
          <TooltipProvider delayDuration={150}>
            <div className="min-[48em]:[&_table]:table-fixed min-[48em]:[&_thead_tr>:nth-child(1)]:w-[22%] min-[48em]:[&_thead_tr>:nth-child(2)]:w-[20%] min-[48em]:[&_thead_tr>:nth-child(3)]:w-[28%] min-[48em]:[&_thead_tr>:nth-child(4)]:w-[18%] min-[48em]:[&_thead_tr>:nth-child(5)]:w-[12%]">
              <AdminTable
                query={query}
                empty={admin("emptyNodes")}
                reset={
                  hasFilter
                    ? () => {
                        setStatus(null);
                        setSearch("");
                        setPage(1);
                      }
                    : undefined
                }
                stacked="nodes"
                label={t("nodes")}
                numeric={[4]}
                columnMeta={[
                  undefined,
                  {
                    header: sortHeader("state", t("columns.state")),
                    sort: ariaSortFor("state"),
                  },
                  {
                    header: sortHeader("used", t("columns.used")),
                    sort: ariaSortFor("used"),
                  },
                  {
                    header: sortHeader("requests", t("columns.requests")),
                    sort: ariaSortFor("requests"),
                  },
                  undefined,
                ]}
                columns={[
                  t("columns.name"),
                  t("columns.state"),
                  t("columns.used"),
                  t("columns.requests"),
                  t("columns.actions"),
                ]}
              >
                {pagedRows?.map(({ node, metrics }) => (
                  <TableRow key={node.id}>
                    <TableCell
                      className="min-w-0"
                      id={`storage-node-${node.id}`}
                      tabIndex={-1}
                    >
                      {node.name}
                      {node.name !== node.bucket && (
                        <div className="m-0 text-xs text-muted-foreground">
                          {node.bucket}
                        </div>
                      )}
                    </TableCell>
                    <NodeUsage node={node} locale={locale} metrics={metrics} />
                    <TableCell>
                      <div className="m-0 hidden text-end text-xs text-muted-foreground [overflow-wrap:anywhere] min-[48em]:max-[76em]:block">
                        {node.name}
                      </div>
                      <div
                        data-storage-node-actions
                        className="[&_button]:min-h-9 max-[47.99375em]:[&>div]:justify-start"
                      >
                        <AdminRowActions
                          name={node.name}
                          pending={action.pending || calibration.pending}
                          loading={testId === node.id && action.pending}
                          actions={[
                            ...(node.status === nodeStatuses.disabled
                              ? []
                              : [
                                  {
                                    label: t("sync"),
                                    icon: <IconRefresh size={16} />,
                                    run: () => sync([node]),
                                  },
                                ]),
                            {
                              label: admin("edit"),
                              icon: <IconEdit size={16} />,
                              run: () => {
                                action.clear();
                                setNotice(undefined);
                                setTestId(undefined);
                                setResult(undefined);
                                setEditor(node);
                              },
                            },
                            {
                              label: t("testSaved"),
                              icon: <IconPlugConnected size={16} />,
                              run: () => {
                                setTestId(node.id);
                                setResult(undefined);
                                setNotice(undefined);
                                void action.run(async () => {
                                  setResult(
                                    savedCheckLabel(
                                      await testSavedNode(node.id),
                                      t,
                                    ),
                                  );
                                });
                              },
                            },
                          ]}
                          onDelete={() => {
                            action.clear();
                            setNotice(undefined);
                            setTestId(undefined);
                            setResult(undefined);
                            setRemove(node);
                          }}
                        />
                      </div>
                      {testId === node.id && !notice && !remove && (
                        <div className="mb-1 block max-w-56">
                          <BusinessError error={action.error} />
                          {typeof result === "string" && (
                            <BusinessNotice>{result}</BusinessNotice>
                          )}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </AdminTable>
            </div>
          </TooltipProvider>
          {totalPages > 1 && (
            <div className="mt-auto flex justify-end pt-2">
              <WorkspacePagination
                total={totalPages}
                value={safePage}
                onChange={setPage}
                scope={t("nodes")}
              />
            </div>
          )}
        </>
      )}
      {editor && (
        <NodeEditor
          node={editor === "new" ? undefined : editor}
          nodes={query.data ?? []}
          onClose={() => setEditor(undefined)}
          onSaved={saved}
        />
      )}
      {remove && (
        <AdminConfirm
          title={t("deleteTitle")}
          body={[
            t("deleteBody", { name: remove.name }),
            remove.objectBytes === null || !remove.fresh
              ? t("unverifiedCloud")
              : remove.objectBytes > 0
                ? t("nonEmptyCloud")
                : "",
          ]
            .filter(Boolean)
            .join(" ")}
          confirm={admin("delete")}
          busy={action.pending}
          error={action.error}
          onClose={() => setRemove(undefined)}
          onConfirm={() => {
            void action.run(async () => {
              await workspaceRequest(
                `/api/admin/storage-nodes/${remove.id}`,
                z.null(),
                { method: "DELETE" },
              );
              saved();
            });
          }}
        />
      )}
    </AdminSection>
  );
}
