"use client";

import {
  accountListSchema,
  adminUserSchema,
  ERROR_CODES,
  type MediaListItem,
  mediaFileSchema,
  mediaFileStatusSchema,
  mediaListItemSchema,
  mediaQuickFilterSchema,
  mediaSortSchema,
  paginatedDataSchema,
  userRoleSchema,
} from "@tikhub/shared";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { EmptyState } from "@/components/shadcn/sections";
import { Skeleton } from "@/components/shadcn/skeleton";
import {
  BusinessError,
  BusinessLoading,
  BusinessNotice,
  WorkspacePagination,
} from "@/components/workspace/workspace-ui";
import { fetchApi } from "@/lib/api-fetch";
import { useDevSession } from "@/lib/dev-session";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import {
  DESKTOP_TOOLBAR_QUERY,
  useDebouncedValue,
  useMediaQueryState,
} from "@/lib/workspace-hooks";
import { MediaBulkActions } from "./media-bulk-actions";
import { MediaDetails } from "./media-details";
import { MediaItem, MediaTableRow } from "./media-item";
import {
  type MediaFilters,
  MediaLibraryControls,
} from "./media-library-controls";
import { MediaResults } from "./media-results";
import { MediaUpload } from "./media-upload";

const listSchema = paginatedDataSchema(mediaListItemSchema);
const adminUsersPageSchema = paginatedDataSchema(adminUserSchema);
const status = mediaFileStatusSchema.enum;
const mediaViews = ["grid", "list"] as const;

export function MediaLibrary({ initialFile }: { initialFile?: string }) {
  const desktop = useMediaQueryState(DESKTOP_TOOLBAR_QUERY);
  const t = useTranslations("Media");
  const governance = useTranslations("Governance");
  const { profile, retryProfile } = useDevSession();
  const isAdmin = profile?.user.role === userRoleSchema.enum.admin;
  const adminUsers = useWorkspaceQuery(
    isAdmin ? "/api/admin/users?sort=newest&page=1&pageSize=100" : null,
    adminUsersPageSchema,
  );
  const ownerOptions =
    isAdmin && profile
      ? [
          ...(adminUsers.data?.items.some((user) => user.id === profile.user.id)
            ? []
            : [
                {
                  value: profile.user.id,
                  label: `${profile.user.name}（${profile.user.email}）`,
                },
              ]),
          ...(adminUsers.data?.items ?? []).map((user) => ({
            value: user.id,
            label: `${user.name}（${user.email}）`,
          })),
        ]
      : undefined;
  const [uploadOwnerId, setUploadOwnerId] = useState<string>();

  const urlSearch = useSearchParams();
  const [filters, setFilters] = useState<MediaFilters>(() => ({
    search: urlSearch.get("search") ?? "",
    quick:
      mediaQuickFilterSchema.safeParse(urlSearch.get("quick")).data ?? null,
    sort: mediaSortSchema.safeParse(urlSearch.get("sort")).data ?? null,
    ownerId: urlSearch.get("ownerId") || null,
  }));
  const { search, quick, sort, ownerId } = filters;
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const [page, setPage] = useState(() => {
    const raw = Number(urlSearch.get("page"));
    return Number.isInteger(raw) && raw > 0 ? raw : 1;
  });
  const [view, setView] = useState<string>(() => {
    const raw = urlSearch.get("view");
    return mediaViews.find((item) => item === raw) ?? "grid";
  });
  const [selection, setSelection] = useState<MediaListItem[]>([]);
  const ResultItem = view === "list" ? MediaTableRow : MediaItem;
  const docked = desktop === true;
  const [opened, setOpened] = useState<MediaListItem>();
  const [linked, setLinked] = useState(initialFile);

  const params = new URLSearchParams();
  if (debouncedSearch) params.set("search", debouncedSearch);
  if (quick) params.set("quick", quick);
  if (sort) params.set("sort", sort);
  if (ownerId) params.set("ownerId", ownerId);
  const criteria = params.toString();
  useEffect(() => {
    const next = new URLSearchParams(criteria);
    if (linked) next.set("file", linked);
    if (view !== "grid") next.set("view", view);
    if (page > 1) next.set("page", String(page));
    const query = next.toString();
    if (query !== urlSearch.toString()) {
      window.history.replaceState(
        null,
        "",
        query ? `/media?${query}` : "/media",
      );
    }
  }, [criteria, linked, page, urlSearch, view]);

  function changeFilters(patch: Partial<MediaFilters>) {
    setOpened(undefined);
    setLinked(undefined);
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  }

  function refresh() {
    list.reload();
    retryProfile();
  }

  const linkedFile = useWorkspaceQuery(
    linked ? `/api/media/${encodeURIComponent(linked)}` : null,
    mediaListItemSchema,
  );
  const activeTrigger = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [deleteRequested, setDeleteRequested] = useState(false);
  const [pendingCleanup, setPendingCleanup] = useState<string[]>([]);

  params.set("page", String(page));
  const list = useWorkspaceQuery(`/api/media?${params}`, listSchema);
  const filtering = Boolean(debouncedSearch || quick || ownerId);
  const matching = list.data?.items ?? [];
  const allSelected =
    matching.length > 0 &&
    matching.every((file) => selection.some(({ id }) => id === file.id));

  function toggle(file: MediaListItem) {
    setSelection((current) =>
      current.some(({ id }) => id === file.id)
        ? current.filter(({ id }) => id !== file.id)
        : [...current, file].slice(0, 100),
    );
  }
  const active = linked
    ? linkedFile.data
    : (matching.find((file) => file.id === opened?.id) ??
      (docked ? matching[0] : opened));
  function openFile(file: MediaListItem) {
    setDeleteRequested(false);
    setLinked(undefined);
    setOpened(file);
  }
  function changePage(next: number) {
    setLinked(undefined);
    setOpened(undefined);
    setPage(next);
  }
  const accounts = useWorkspaceQuery(
    active ? "/api/accounts" : null,
    accountListSchema,
  );
  const totalPages = list.data?.pagination.totalPages ?? 0;
  const displayPage = Math.max(1, totalPages);

  const refreshAfterCleanup = useEffectEvent((finished: string[]) => {
    setPendingCleanup((current) =>
      current.filter((id) => !finished.includes(id)),
    );
    list.reload();
    retryProfile();
  });

  useEffect(() => {
    if (!pendingCleanup.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    let attempts = 0;
    const maxAttempts = 12;

    async function checkCleanup() {
      attempts += 1;
      const results = await Promise.allSettled(
        pendingCleanup.map((id) =>
          fetchApi(`/api/media/${encodeURIComponent(id)}`, mediaFileSchema, {
            signal,
          }),
        ),
      );
      if (signal.aborted) return;
      const finished = pendingCleanup.filter((_, index) => {
        const response = results[index];
        return (
          response.status === "fulfilled" &&
          (response.value.ok
            ? response.value.data.status !== status.deleting
            : response.value.error.code === ERROR_CODES.NOT_FOUND)
        );
      });
      if (finished.length) refreshAfterCleanup(finished);
      else if (attempts < maxAttempts) {
        const delay = Math.min(30_000, 5000 * 2 ** Math.min(attempts - 1, 3));
        timer = window.setTimeout(checkCleanup, delay);
      }
    }

    let timer = window.setTimeout(checkCleanup, 5000);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pendingCleanup]);

  let feedback = null;
  if (list.error) {
    feedback = <BusinessError error={list.error} />;
  } else if (list.data && page > displayPage) {
    feedback = (
      <Button variant="outline" onClick={() => changePage(displayPage)}>
        {t("returnToResults")}
      </Button>
    );
  } else if (list.data && matching.length === 0) {
    feedback = (
      <EmptyState
        action={
          !filtering && (
            <Button variant="outline" asChild>
              <Link href="/publish">{t("openPublish")}</Link>
            </Button>
          )
        }
      >
        {t(filtering ? "noMatches" : "empty")}
      </EmptyState>
    );
  }

  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <MediaUpload
        desktop={desktop}
        ownerOptions={ownerOptions}
        ownerId={uploadOwnerId ?? profile?.user.id}
        onOwnerChange={setUploadOwnerId}
        onUploaded={() => {
          setPage(1);
          refresh();
        }}
      />
      <MediaLibraryControls
        total={list.data?.pagination.total}
        filtering={filtering}
        ownerOptions={ownerOptions}
        selectPage={
          matching.length > 0 && (
            <>
              <Button
                variant="outline"
                disabled={
                  allSelected ||
                  selection.length +
                    matching.filter(
                      (file) => !selection.some(({ id }) => id === file.id),
                    ).length >
                    100
                }
                onClick={() =>
                  setSelection((current) =>
                    [
                      ...current,
                      ...matching.filter(
                        (file) => !current.some(({ id }) => id === file.id),
                      ),
                    ].slice(0, 100),
                  )
                }
              >
                {governance("selectAll")}
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  setSelection((current) => {
                    const pageIds = new Set(matching.map(({ id }) => id));
                    const selectedIds = new Set(current.map(({ id }) => id));
                    const kept = current.filter(({ id }) => !pageIds.has(id));
                    const added = matching.filter(
                      (file) => !selectedIds.has(file.id),
                    );
                    return [...kept, ...added].slice(0, 100);
                  })
                }
              >
                {governance("invertSelection")}
              </Button>
            </>
          )
        }
        desktop={desktop}
        filters={filters}
        searchInput={searchInput}
        view={view}
        bulkActions={
          <MediaBulkActions
            files={selection}
            onChanged={(finished, pending) => {
              if (linked) linkedFile.reload();
              setSelection((current) =>
                current.filter(({ id }) => !finished.includes(id)),
              );
              if (pending.length)
                setPendingCleanup((current) => [
                  ...new Set([...current, ...pending]),
                ]);
              refresh();
            }}
          />
        }
        onView={setView}
        onFilter={changeFilters}
      />
      <div
        className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 data-[docked=true]:grid-cols-[minmax(0,1fr)_clamp(17.5rem,20vw,20rem)]"
        data-docked={docked}
      >
        <div className="flex min-w-0 flex-col gap-3">
          {deleteRequested && (
            <BusinessNotice>{t("deleteRequested")}</BusinessNotice>
          )}
          <MediaResults
            table={view === "list"}
            busy={list.loading}
            loading={list.loading && !list.data}
            feedback={feedback}
          >
            {matching.map((file) => (
              <ResultItem
                key={file.id}
                file={file}
                selected={selection.some(({ id }) => id === file.id)}
                selectable={selection.length < 100}
                onSelect={() => toggle(file)}
                active={active?.id === file.id}
                triggerRef={active?.id === file.id ? activeTrigger : undefined}
                onOpen={() => openFile(file)}
              />
            ))}
          </MediaResults>
          <WorkspacePagination
            value={page}
            total={page <= displayPage ? totalPages : 0}
            onChange={changePage}
          />
          {linkedFile.loading && <BusinessLoading />}
          <BusinessError error={linkedFile.error} />
        </div>
        {docked && !active && (
          <aside className="scrollbar-none sticky top-[calc(var(--app-shell-header-offset)+1rem)] max-h-[calc(100dvh-var(--app-shell-header-offset)-2rem)] min-w-0 overflow-auto overscroll-contain rounded-control border border-solid border-border bg-panel p-4 [&_*]:focus-visible:scroll-mt-4 [&_*]:focus-visible:scroll-mb-28">
            {list.loading || linkedFile.loading ? (
              <>
                <Skeleton style={{ aspectRatio: "16 / 9" }} />
                <BusinessLoading />
              </>
            ) : (
              <p className="text-muted-foreground m-0 text-sm">
                {t("emptyDetail")}
              </p>
            )}
          </aside>
        )}
        {active && (
          <MediaDetails
            key={active.id}
            accounts={accounts.data ?? []}
            docked={docked}
            file={active}
            onClose={() => {
              const trigger = activeTrigger.current;
              setOpened(undefined);
              setLinked(undefined);
              requestAnimationFrame(() => {
                if (trigger?.isConnected) trigger.focus();
                else searchInput.current?.focus();
              });
            }}
            onScheduleChanged={() => {
              list.reload();
              if (linked) linkedFile.reload();
              retryProfile();
            }}
            onDeleted={() => {
              setOpened(undefined);
              setLinked(undefined);
              setSelection((current) =>
                current.filter(({ id }) => id !== active.id),
              );
              requestAnimationFrame(() => searchInput.current?.focus());
              if (page > 1 && list.data?.items.length === 1) setPage(page - 1);
              setDeleteRequested(true);
              setPendingCleanup((current) => [
                ...new Set([...current, active.id]),
              ]);
              list.reload();
              retryProfile();
            }}
          />
        )}
      </div>
    </div>
  );
}
