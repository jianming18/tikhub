"use client";

import { IconCloudUpload, IconUpload, IconX } from "@tabler/icons-react";
import {
  ERROR_CODES,
  type MediaFile,
  videoMimeTypeSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  InspectionStatus,
  TransferStatus,
} from "@/components/publish/transfer-status";
import { Button } from "@/components/shadcn/button";
import {
  DropAccept,
  DropIdle,
  DropReject,
  VideoDrop,
} from "@/components/shadcn/file-picker";
import { CheckField } from "@/components/shadcn/workspace-fields";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { cn } from "@/lib/cn";
import { useDevSession } from "@/lib/dev-session";
import { leaveUpload, TransferControl } from "@/lib/multipart-upload";
import { uploadPublishVideo } from "@/lib/publish-upload";
import { requestError, type WorkspaceError } from "@/lib/workspace-api";

type UploadState =
  | { phase: "uploading"; progress: number }
  | { phase: "idle" }
  | { phase: "error"; error: WorkspaceError }
  | { phase: "rejected" }
  | { phase: "cancelled" };

export function MediaPicker({
  file,
  setFile,
  selected,
  invalid,
  onSelect,
  onChange,
  maxFileSize,
  ownerId,
}: {
  file: File | null;
  setFile: (value: File | null) => void;
  selected: MediaFile | null;
  invalid: boolean;
  onSelect: (file: MediaFile | null) => void;
  onChange: () => void;
  maxFileSize?: number;
  ownerId?: string;
}) {
  const { mock } = useDevSession();
  const t = useTranslations("Publish");
  const [upload, setUpload] = useState<UploadState>({ phase: "idle" });
  const [simulateFailure, setSimulateFailure] = useState(false);

  const [control, setControl] = useState(() => new TransferControl());
  const transfer = useRef<AbortController | null>(null);
  useEffect(() => () => transfer.current?.abort(leaveUpload), []);

  async function start(candidate: File) {
    if (transfer.current) return;
    setFile(candidate);
    const control = new TransferControl();
    setControl(control);
    const controller = new AbortController();
    const { signal } = controller;
    transfer.current = controller;
    setUpload({ phase: "uploading", progress: 0 });
    setSimulateFailure(false);
    try {
      const result = await uploadPublishVideo(candidate, {
        mock,
        control,
        simulateFailure,
        maxFileSize,
        ownerId,
        signal,
        progress: (progress) => setUpload({ phase: "uploading", progress }),
      });
      if (result.error) {
        if (
          result.error === ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED ||
          result.error === ERROR_CODES.VALIDATION_ERROR
        )
          setFile(null);
        setUpload({ phase: "error", error: result.error });
      } else {
        onSelect(result.file);
        setUpload({ phase: "idle" });
      }
    } catch (error) {
      if (signal.aborted) setFile(null);
      setUpload(
        signal.aborted
          ? { phase: "cancelled" }
          : { phase: "error", error: requestError(error) },
      );
    } finally {
      transfer.current = null;
      onChange();
    }
  }

  const busy = upload.phase === "uploading";
  const preview = file ?? selected;

  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-2 empty:hidden",
        !preview && "h-full w-full",
      )}
      data-media
      tabIndex={-1}
    >
      {mock && upload.phase === "error" && (
        <div className="pointer-events-auto rounded-panel border border-border bg-panel/92 p-3 shadow-panel backdrop-blur-sm">
          <CheckField
            label={t("simulateUploadFailure")}
            checked={simulateFailure}
            disabled={busy}
            onCheckedChange={setSimulateFailure}
          />
        </div>
      )}
      {preview ? (
        busy && (
          <div className="pointer-events-auto mx-auto flex w-[min(100%,16rem)] min-w-0 flex-col gap-2 rounded-panel border border-border bg-panel/92 p-4 shadow-panel backdrop-blur-sm">
            <div
              className="m-0 text-xs font-medium text-foreground"
              aria-live="polite"
            >
              {t("uploadProgress", { progress: upload.progress })}
            </div>
            <progress
              max={100}
              className="w-full accent-primary"
              value={upload.progress}
              aria-label={t("uploading")}
            />
            {file && (
              <TransferStatus
                control={control}
                progress={upload.progress}
                size={file.size}
              />
            )}
            {upload.progress < 100 && (
              <div className="flex min-w-0 flex-wrap items-center gap-4">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => transfer.current?.abort()}
                >
                  {t("cancelUpload")}
                </Button>
              </div>
            )}
          </div>
        )
      ) : (
        <VideoDrop
          className="@container/upload grid min-h-0 w-full flex-1 cursor-pointer place-items-center rounded-[2.5rem] border border-transparent bg-transparent text-panel hover:bg-[color-mix(in_srgb,var(--color-panel)_6%,transparent)] focus-visible:border-panel focus-visible:bg-[color-mix(in_srgb,var(--color-panel)_10%,transparent)] data-[accept]:border-dashed data-[accept]:border-panel data-[accept]:bg-[color-mix(in_srgb,var(--color-panel)_16%,transparent)] data-[reject]:border-dashed data-[reject]:border-panel data-[reject]:bg-[color-mix(in_srgb,var(--color-foreground)_75%,transparent)] motion-safe:transition-[border-color,background-color] motion-safe:duration-150"
          aria-label={t("dropVideo")}
          accept={videoMimeTypeSchema.options}
          maxSize={maxFileSize ?? Number.POSITIVE_INFINITY}
          multiple={false}
          onDrop={([candidate]) => {
            if (candidate) void start(candidate);
          }}
          onReject={(rejected) => {
            setUpload(
              maxFileSize !== undefined &&
                rejected.some(({ file }) => file.size > maxFileSize)
                ? {
                    phase: "error",
                    error: ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
                  }
                : { phase: "rejected" },
            );
          }}
        >
          <div
            className="flex min-w-0 items-center justify-center gap-[1.8cqw] rounded-full border border-dashed border-[color-mix(in_srgb,var(--color-panel)_42%,transparent)] bg-[color-mix(in_srgb,var(--color-panel)_10%,transparent)] px-[4.5cqw] py-[2.2cqw] backdrop-blur-sm"
            style={{ pointerEvents: "none" }}
          >
            <span
              data-drop-icon=""
              className="inline-flex shrink-0 items-center justify-center"
              aria-hidden="true"
            >
              <DropIdle>
                <IconCloudUpload className="size-[4.4cqw]" />
              </DropIdle>
              <DropAccept>
                <IconUpload className="size-[4.4cqw]" />
              </DropAccept>
              <DropReject>
                <IconX className="size-[4.4cqw]" />
              </DropReject>
            </span>
            <div className="m-0 text-center text-[3.4cqw] font-semibold">
              <DropIdle>{t("dropVideo")}</DropIdle>
              <DropAccept>{t("dropAccept")}</DropAccept>
              <DropReject>{t("dropReject")}</DropReject>
            </div>
          </div>
        </VideoDrop>
      )}
      {!mock && file && selected && upload.phase === "idle" && (
        <div className="pointer-events-auto mx-auto w-fit rounded-full border border-border bg-panel/92 px-3 py-1 shadow-panel backdrop-blur-sm">
          <InspectionStatus id={selected.id} refresh={onChange} />
        </div>
      )}
      {invalid && !selected && (
        <div
          className="pointer-events-auto text-sm text-destructive"
          role="alert"
        >
          {t("mediaRequired")}
        </div>
      )}
      {upload.phase === "rejected" && (
        <div
          className="pointer-events-auto text-sm text-destructive"
          role="alert"
        >
          {t("chooseOneVideo")} {t("videoFormats")}
        </div>
      )}
      {upload.phase === "cancelled" && (
        <div
          className="pointer-events-auto text-sm text-muted-foreground"
          role="status"
        >
          {t("uploadCancelled")}
        </div>
      )}
      {upload.phase === "error" && (
        <div className="pointer-events-auto">
          <BusinessError
            error={upload.error}
            retry={file ? () => void start(file) : undefined}
          />
        </div>
      )}
    </div>
  );
}
