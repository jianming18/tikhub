"use client";

import { IconLoader } from "@tabler/icons-react";
import { videoMimeTypeSchema } from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  InspectionStatus,
  TransferStatus,
} from "@/components/publish/transfer-status";
import { Button } from "@/components/shadcn/button";
import { FilePicker } from "@/components/shadcn/file-picker";
import { ToolbarSlot } from "@/components/shadcn/workspace-elements";
import { ChoiceField } from "@/components/shadcn/workspace-fields";
import { QuotaProgress } from "@/components/workspace/quota-progress";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import { leaveUpload, TransferControl } from "@/lib/multipart-upload";
import {
  formatBytes,
  formatR2Bytes,
  usagePercent,
} from "@/lib/overview-format";
import { uploadPublishVideo } from "@/lib/publish-upload";
import { requestError, type WorkspaceError } from "@/lib/workspace-api";

export function MediaUpload({
  desktop,
  onUploaded,
  ownerOptions,
  ownerId,
  onOwnerChange,
}: {
  desktop: boolean | undefined;
  onUploaded: () => void;
  ownerOptions?: { value: string; label: string }[];
  ownerId?: string;
  onOwnerChange?: (value: string) => void;
}) {
  const t = useTranslations("Publish");
  const media = useTranslations("Media");
  const locale = useLocale();
  const { mock, profile, profileError } = useDevSession();
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState<WorkspaceError>();
  const [uploaded, setUploaded] = useState<string>();
  const [candidate, setCandidate] = useState<File>();
  const [control, setControl] = useState(() => new TransferControl());
  const transfer = useRef<AbortController>(null);
  useEffect(() => () => transfer.current?.abort(leaveUpload), []);

  async function upload(file: File | null) {
    if (!file || !profile || transfer.current) return;
    const control = new TransferControl();
    setControl(control);
    const controller = new AbortController();
    const { signal } = controller;
    transfer.current = controller;
    setError(undefined);
    setUploaded(undefined);
    setCandidate(file);
    setProgress(0);
    try {
      const targetOwnerId =
        ownerId && ownerId !== profile.user.id ? ownerId : undefined;
      const result = await uploadPublishVideo(file, {
        mock,
        control,
        maxFileSize: targetOwnerId
          ? undefined
          : profile.quotaTier?.maxFileSizeBytes,
        ownerId: targetOwnerId,
        signal,
        progress: setProgress,
      });
      if (signal.aborted) return;
      if (result.error) {
        setError(result.error);
      } else {
        setUploaded(result.file.id);
        setCandidate(undefined);
        onUploaded();
      }
    } catch (error) {
      if (!signal.aborted) setError(requestError(error));
    } finally {
      if (signal.aborted) setCandidate(undefined);
      transfer.current = null;
      setProgress(undefined);
    }
  }

  const buckets = profile?.storageSummary;
  const usedBytes = buckets ? buckets.usedBytes : profile?.usage.storageBytes;
  const limitBytes = buckets
    ? buckets.totalCapacityBytes
    : profile?.quotaTier?.maxStorageBytes;
  const formatSize = buckets ? formatR2Bytes : formatBytes;
  const storageLabel = media(buckets ? "allBucketsStorage" : "storage");
  const percent =
    usedBytes !== undefined && limitBytes !== undefined
      ? usagePercent(usedBytes, limitBytes)
      : 0;
  const storageValue =
    usedBytes !== undefined && limitBytes !== undefined
      ? media("storageUsed", {
          used: formatSize(usedBytes, locale),
          limit: formatSize(limitBytes, locale),
        })
      : undefined;
  const tools = (
    <div className="gap-2 justify-between flex min-w-0 flex-wrap items-center">
      {profile &&
        storageValue &&
        usedBytes !== undefined &&
        limitBytes !== undefined && (
          <div className="min-w-[120px] gap-[3px] flex-1 flex min-w-0 flex-col">
            <p className="text-muted-foreground m-0 text-xs">
              {buckets ? `${storageLabel} · ` : ""}
              {storageValue} ({Math.round(percent)}%)
            </p>
            <QuotaProgress
              compact
              used={usedBytes}
              limit={limitBytes}
              label={storageLabel}
              value={storageValue}
            />
          </div>
        )}
      {progress !== undefined && progress < 100 && (
        <Button variant="outline" onClick={() => transfer.current?.abort()}>
          {t("cancelUpload")}
        </Button>
      )}
      {ownerOptions && ownerOptions.length > 0 && onOwnerChange && (
        <ChoiceField
          aria-label={media("uploadOwner")}
          width="default"
          value={ownerId ?? profile?.user.id ?? ""}
          onChange={(value) => {
            if (value) onOwnerChange(value);
          }}
          options={ownerOptions}
        />
      )}
      <FilePicker
        accept={videoMimeTypeSchema.options.join(",")}
        onChange={(file) => void upload(file)}
      >
        {({ onClick }) => (
          <Button
            className="h-9"
            disabled={!profile || progress !== undefined}
            aria-busy={progress !== undefined}
            onClick={onClick}
          >
            {progress !== undefined && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {media("uploadVideo")}
          </Button>
        )}
      </FilePicker>
    </div>
  );
  return (
    <>
      {desktop === true ? (
        <ToolbarSlot target="#media-tools">{tools}</ToolbarSlot>
      ) : desktop === false ? (
        tools
      ) : null}
      <BusinessError error={profileError} />
      {progress !== undefined && (
        <>
          <p className="m-0 text-xs" aria-live="polite">
            {t("uploadProgress", { progress })}
          </p>
          {candidate && (
            <TransferStatus
              control={control}
              progress={progress}
              size={candidate.size}
            />
          )}
          <progress
            max={100}
            className="w-full h-2 accent-primary"
            value={progress}
            aria-label={t("uploading")}
          />
        </>
      )}
      {uploaded && (
        <p className="m-0 text-sm" role="status">
          {media("uploadComplete")}
        </p>
      )}
      {uploaded && !mock && (
        <InspectionStatus id={uploaded} refresh={onUploaded} />
      )}
      {!mock && !uploaded && (
        <p className="text-muted-foreground m-0 text-xs">{t("resumeHint")}</p>
      )}
      <BusinessError
        error={error}
        retry={candidate ? () => void upload(candidate) : undefined}
      />
    </>
  );
}
