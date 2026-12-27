"use client";

import { IconPencil, IconTrash } from "@tabler/icons-react";
import {
  accountGroupsPageSchema,
  collectionNameSchema,
  deletedResourceSchema,
  mediaCollectionsPageSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { InputField } from "@/components/shadcn/editor-fields";
import { FormActions } from "@/components/shadcn/form-actions";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import {
  BusinessError,
  BusinessLoading,
  WorkspacePagination,
} from "@/components/workspace/workspace-ui";
import {
  canRetainWorkspaceData,
  jsonMutation,
  readAllPages,
  requestError,
  useWorkspaceAction,
  useWorkspaceQuery,
  type WorkspaceError,
  workspaceRequest,
} from "@/lib/workspace-api";

type Kind = "groups" | "folders" | "tags";
function collectionPath(kind: Kind) {
  return `/api/${kind === "groups" ? "accounts" : "media"}/${kind}`;
}

export function useCollectionOptions(
  kind: Kind,
  revision = 0,
  { enabled = true, retain = false } = {},
) {
  const schema =
    kind === "groups" ? accountGroupsPageSchema : mediaCollectionsPageSchema;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    revision: number;
    attempt: number;
    options?: { value: string; label: string }[];
    error?: WorkspaceError;
  }>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const path = collectionPath(kind);
    async function read() {
      const items = await readAllPages(
        path,
        schema.shape.items.element,
        options.signal,
      );
      if (!options.signal.aborted)
        setResult({
          revision,
          attempt,
          options: items.map(({ id, name }) => ({ value: id, label: name })),
        });
    }
    void read().catch((error) => {
      if (options.signal.aborted) return;
      const code = requestError(error);
      setResult((previous) => ({
        revision,
        attempt,
        error: code,
        options:
          retain && canRetainWorkspaceData(code)
            ? previous?.options
            : undefined,
      }));
    });
    return () => controller.abort();
  }, [kind, schema, revision, attempt, enabled, retain]);
  const current = result?.revision === revision && result.attempt === attempt;
  return {
    loading: enabled && !current,
    options: result?.options ?? [],
    error: current ? result.error : undefined,
    reload: () => setAttempt((value) => value + 1),
  };
}

export function CollectionManager({
  kind,
  onClose,
  onChanged,
}: {
  kind: Kind;
  onClose: () => void;
  onChanged: (deletedId?: string) => void;
}) {
  useOverlayFocus();
  const t = useTranslations("Governance");
  const common = useTranslations("Business");
  const [page, setPage] = useState(1);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string>();
  const [deleting, setDeleting] = useState<string>();
  const path = collectionPath(kind);
  const schema =
    kind === "groups" ? accountGroupsPageSchema : mediaCollectionsPageSchema;
  const query = useWorkspaceQuery(`${path}?page=${page}`, schema);
  const action = useWorkspaceAction();
  const valid = collectionNameSchema.safeParse({ name });
  return (
    <OverlayPanel
      closeLabel={common("close")}
      open
      onClose={onClose}
      title={t(kind)}
      dismissOnEscape={!action.pending}
      dismissOnOutside={!action.pending}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid.success) return;
            void action.run(async () => {
              await workspaceRequest(
                editing ? `${path}/${encodeURIComponent(editing)}` : path,
                schema.shape.items.element,
                jsonMutation(editing ? "PATCH" : "POST", valid.data),
              );
              setName("");
              setEditing(undefined);
              query.reload();
              onChanged();
            });
          }}
        >
          <div className="flex min-w-0 flex-col gap-2">
            <InputField
              label={t("name")}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              maxLength={100}
            />
            <FormActions>
              {editing && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setEditing(undefined);
                    setName("");
                  }}
                >
                  {common("back")}
                </Button>
              )}
              <Button
                aria-busy={action.pending && !deleting}
                disabled={!valid.success || !!(action.pending && !deleting)}
                type="submit"
              >
                {t(editing ? "save" : "create")}
              </Button>
            </FormActions>
          </div>
        </form>
        <BusinessError error={action.error ?? query.error} />
        {query.loading && !query.data && <BusinessLoading />}
        {query.data?.items.map((item) => (
          <div
            className="flex min-w-0 items-center justify-between gap-4"
            key={item.id}
          >
            <div className="m-0 text-sm" style={{ overflowWrap: "anywhere" }}>
              {item.name} ·{" "}
              {"accountCount" in item ? item.accountCount : item.mediaCount}
            </div>
            {deleting === item.id ? (
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  size="sm"
                  aria-busy={action.pending}
                  disabled={!!action.pending}
                  onClick={() =>
                    void action.run(async () => {
                      await workspaceRequest(
                        `${path}/${encodeURIComponent(item.id)}`,
                        deletedResourceSchema,
                        { method: "DELETE" },
                      );
                      setDeleting(undefined);
                      if (editing === item.id) {
                        setEditing(undefined);
                        setName("");
                      }
                      if (query.data?.items.length === 1 && page > 1)
                        setPage(page - 1);
                      else query.reload();
                      onChanged(item.id);
                    })
                  }
                >
                  {t("delete")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDeleting(undefined)}
                >
                  {common("back")}
                </Button>
              </div>
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={action.pending}
                  aria-label={t("editName", { name: item.name })}
                  onClick={() => {
                    setName(item.name);
                    setEditing(item.id);
                    action.clear();
                  }}
                >
                  <IconPencil size={16} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={action.pending}
                  aria-label={t("deleteName", { name: item.name })}
                  onClick={() => {
                    setDeleting(item.id);
                    action.clear();
                  }}
                >
                  <IconTrash size={16} />
                </Button>
              </div>
            )}
          </div>
        ))}
        <WorkspacePagination
          total={query.data?.pagination.totalPages}
          value={page}
          onChange={setPage}
        />
      </div>
    </OverlayPanel>
  );
}
