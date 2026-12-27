"use client";

import { IconLoader } from "@tabler/icons-react";
import {
  bulkMediaResultSchema,
  ERROR_CODES,
  type MediaListItem,
  mediaFileStatusSchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { CheckField } from "@/components/shadcn/workspace-fields";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { formatBytes } from "@/lib/overview-format";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";

type BulkFile = {
  id: string;
  originalFilename: string;
  sizeBytes?: number;
  scheduledJobs?: unknown[];
  owner?: MediaListItem["owner"];
};

export function MediaBulkActions({
  files,
  onChanged,
}: {
  files: BulkFile[];
  onChanged: (finished: string[], pending: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const t = useTranslations("Governance");
  return (
    <>
      <Button
        variant="destructive"
        disabled={!files.length}
        onClick={() => setOpen(true)}
      >
        {t("bulk.delete")}
      </Button>
      {open && (
        <BulkDeleteDialog
          files={files}
          onClose={() => setOpen(false)}
          onChanged={onChanged}
        />
      )}
    </>
  );
}

function BulkDeleteDialog({
  files: selection,
  onClose,
  onChanged,
}: {
  files: BulkFile[];
  onClose: () => void;
  onChanged: (finished: string[], pending: string[]) => void;
}) {
  useOverlayFocus();
  const t = useTranslations("Governance");
  const media = useTranslations("Media");
  const common = useTranslations("Business");
  const locale = useLocale();
  const action = useWorkspaceAction();
  const [files] = useState(selection);
  const [confirmed, setConfirmed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [result, setResult] = useState<{
    success: number;
    errors: { id: string; name: string; code: string }[];
    pending: number;
  }>();

  function submit() {
    void action.run(async () => {
      const mediaFileIds = files.map(({ id }) => id);
      const fileById = new Map(files.map((file) => [file.id, file]));
      const response = await workspaceRequest(
        "/api/media/bulk/delete",
        bulkMediaResultSchema,
        jsonMutation("POST", { mediaFileIds, confirmed: true }),
      );
      const finished = response.results.flatMap((item) =>
        "error" in item ? [] : [item.id],
      );
      const pending = response.results.flatMap((item) =>
        "cleanupStatus" in item &&
        item.cleanupStatus === mediaFileStatusSchema.enum.deleting
          ? [item.id]
          : [],
      );
      const errors = response.results.flatMap((item) =>
        "error" in item
          ? [
              {
                id: item.id,
                name: fileById.get(item.id)?.originalFilename ?? item.id,
                code: item.error.code,
              },
            ]
          : [],
      );
      setResult({ success: finished.length, errors, pending: pending.length });
      onChanged(finished, pending);
    });
  }

  return (
    <OverlayPanel
      initialFocusRef={cancelRef}
      closeLabel={common("close")}
      open={true}
      title={t("bulk.delete")}
      onClose={() => {
        if (!action.pending) onClose();
      }}
    >
      <div className="flex min-w-0 flex-col gap-4">
        {!result && (
          <>
            <p className="m-0 text-sm">
              {t("selectionCount", { count: files.length })}
            </p>
            <p
              className="text-muted-foreground m-0 text-xs"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {media("confirmImpact", {
                size: formatBytes(
                  files.reduce((sum, file) => sum + (file.sizeBytes ?? 0), 0),
                  locale,
                ),
                scheduled: files.reduce(
                  (sum, file) => sum + (file.scheduledJobs?.length ?? 0),
                  0,
                ),
              })}
            </p>
            {files.some((file) => file.owner) && (
              <div className="flex min-w-0 flex-col gap-1 rounded-control border border-solid border-border bg-muted/50 px-3 py-2 text-xs">
                <p className="m-0 font-medium text-foreground">
                  {media("bulkOwnersHeading")}
                </p>
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-muted-foreground">
                  {[
                    ...files
                      .reduce(
                        (map, file) => {
                          if (!file.owner) return map;
                          const entry = map.get(file.owner.id);
                          if (entry) entry.count += 1;
                          else
                            map.set(file.owner.id, {
                              owner: file.owner,
                              count: 1,
                            });
                          return map;
                        },
                        new Map<
                          string,
                          {
                            owner: NonNullable<MediaListItem["owner"]>;
                            count: number;
                          }
                        >(),
                      )
                      .values(),
                  ].map(({ owner, count }) => (
                    <li key={owner.id} className="tabular-nums">
                      {media("bulkOwnerCount", {
                        name: owner.name,
                        email: owner.email,
                        count,
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <CheckField
              checked={confirmed}
              onCheckedChange={setConfirmed}
              label={t("confirmDelete")}
            />
            <BusinessError error={action.error} />
            <div className="justify-end flex min-w-0 flex-wrap items-center gap-4">
              <Button
                ref={cancelRef}
                variant="outline"
                disabled={action.pending}
                onClick={onClose}
              >
                {common("back")}
              </Button>
              <Button
                variant="destructive"
                disabled={!confirmed || action.pending}
                aria-busy={action.pending}
                onClick={submit}
              >
                {action.pending && (
                  <IconLoader
                    aria-hidden
                    size={14}
                    className="motion-safe:animate-spin"
                  />
                )}
                {t("bulk.delete")}
              </Button>
            </div>
          </>
        )}
        {result && (
          <>
            <BusinessNotice>
              {t("bulkResult", {
                count: result.success,
                pending: result.pending,
              })}
            </BusinessNotice>
            {result.errors.some(
              ({ code }) => code === ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
            ) && (
              <div role="alert" className="text-sm text-destructive">
                {t("blockedDelete")}
              </div>
            )}
            {result.errors.map(({ id, name }) => (
              <p
                className="text-muted-foreground m-0 text-sm"
                key={id}
                style={{ overflowWrap: "anywhere" }}
              >
                {name}
              </p>
            ))}
            <div className="justify-end flex min-w-0 flex-wrap items-center gap-4">
              <Button variant="outline" onClick={onClose}>
                {common("close")}
              </Button>
            </div>
          </>
        )}
      </div>
    </OverlayPanel>
  );
}
