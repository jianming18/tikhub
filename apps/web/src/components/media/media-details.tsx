"use client";

import {
  IconLoader,
  IconPlayerPlayFilled,
  IconTrash,
} from "@tabler/icons-react";
import {
  calendarClock,
  calendarDate,
  ERROR_CODES,
  type MediaListItem,
  mediaFileStatusSchema,
  minimumScheduleLeadMs,
  publishCalendarRescheduleSchema,
  publishRescheduleResultSchema,
  resolveCalendarTime,
  type SocialAccount,
} from "@tikhub/shared";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  ScheduleField,
  type ScheduleValue,
} from "@/components/publish/publish-fields";
import { VideoPreview } from "@/components/publish/video-preview";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/shadcn/tabs";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { cn } from "@/lib/cn";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatBytes } from "@/lib/overview-format";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { DownloadMedia, MediaHistory } from "./media-history";
import { mediaPublishState, Thumbnail } from "./media-item";
import { MediaSpecs, MediaStatusIcon } from "./media-specs";

function MediaPreview({ file }: { file: MediaListItem }) {
  const t = useTranslations("Media");
  const [playing, setPlaying] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0 [--portrait-max-width:min(100%,30dvh)]"
      aria-label={t("preview")}
      onKeyDown={(event) => {
        if (
          playing &&
          event.key === "Escape" &&
          !event.nativeEvent.isComposing &&
          !document.fullscreenElement
        ) {
          event.stopPropagation();
          setPlaying(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        className={cn(
          "cursor-pointer border-0 bg-transparent text-left text-foreground disabled:cursor-not-allowed disabled:opacity-50",
          playing
            ? "self-end p-1 text-sm text-focus underline underline-offset-[3px]"
            : "relative grid overflow-hidden rounded-control p-0 [&>span:last-child]:grid [&>span:last-child]:size-10 [&>span:last-child]:place-items-center [&>span:last-child]:place-self-center [&>span:last-child]:absolute [&>span:last-child]:rounded-full [&>span:last-child]:bg-primary [&>span:last-child]:text-primary-foreground",
        )}
        ref={trigger}
        aria-expanded={playing}
        aria-label={t(playing ? "closePreview" : "preview")}
        onClick={() => setPlaying(!playing)}
      >
        {playing ? (
          t("closePreview")
        ) : (
          <>
            <Thumbnail file={file} />
            <span>
              <IconPlayerPlayFilled size={18} />
            </span>
          </>
        )}
      </button>
      {playing && (
        <VideoPreview
          autoPlay
          file={null}
          mediaId={file.id}
          unavailableMessage={t("previewUnavailable")}
        />
      )}
    </fieldset>
  );
}

export function MediaDetails({
  file,
  accounts,
  docked,
  onClose,
  onScheduleChanged,
  onDeleted,
}: {
  file: MediaListItem;
  accounts: SocialAccount[];
  docked: boolean;
  onClose: () => void;
  onScheduleChanged: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("Media");
  const locale = useLocale();
  const cancelDeletion = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const [confirmation, setConfirmation] = useState<
    "idle" | "open" | "dismissed"
  >("idle");
  const confirm = confirmation === "open";
  const deletion = useWorkspaceAction();
  const ready = file.status === mediaFileStatusSchema.enum.ready;

  // 提交期间两个按钮都会禁用，失败后将焦点留在确认层的安全操作上。
  useEffect(() => {
    if (confirm && deletion.error && !deletion.pending)
      cancelDeletion.current?.focus();
  }, [confirm, deletion.error, deletion.pending]);

  function closeConfirm() {
    if (!deletion.pending) {
      setConfirmation("dismissed");
      deletion.clear();
    }
  }

  const [historyVersion, refreshHistory] = useState(0);

  const content = (
    <div className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
      {ready && <MediaPreview file={file} />}
      <div className="gap-[5px] flex min-w-0 flex-col">
        <p className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">
          {file.originalFilename}
        </p>
        <div className="gap-[5px] flex min-w-0 flex-wrap items-center">
          <Badge className="text-[11px]">
            {<MediaStatusIcon value={file.status} />}
            {t(`statuses.${file.status}`)}
          </Badge>
          <p className="text-muted-foreground m-0 text-xs">
            {t(mediaPublishState(file))}
          </p>
          {file.owner && (
            <p className="text-muted-foreground m-0 text-xs">
              {file.owner.name} ({file.owner.email})
            </p>
          )}
        </div>
      </div>
      {file.status === mediaFileStatusSchema.enum.delete_failed && (
        <p className="text-muted-foreground m-0 text-sm">{t("cleanupHelp")}</p>
      )}
      <Tabs
        defaultValue="info"
        className="[&_[role=tab]]:px-1.5 [&_[role=tabpanel]>div:first-child]:border-t-0"
      >
        <TabsList className="flex [&>button]:flex-1" aria-label={t("details")}>
          <TabsTrigger
            className="inline-flex items-center justify-center gap-2"
            value="info"
          >
            {t("info")}
          </TabsTrigger>
          <TabsTrigger
            className="inline-flex items-center justify-center gap-2"
            value="history"
            aria-label={t("history")}
          >
            {t("records")}
          </TabsTrigger>
          <TabsTrigger
            className="inline-flex items-center justify-center gap-2"
            value="schedule"
            aria-label={t("schedule")}
          >
            {t("columns.schedule")}
          </TabsTrigger>
        </TabsList>
        <TabsContent className="pt-3" value="info">
          <MediaSpecs file={file} />
        </TabsContent>
        <TabsContent value="history">
          <MediaHistory key={historyVersion} file={file} accounts={accounts} />
        </TabsContent>
        <TabsContent value="schedule">
          <div className="flex min-w-0 flex-col gap-2 border-t border-solid border-border pt-3">
            <h2 className="m-0 font-semibold text-base">{t("schedule")}</h2>
            {file.scheduledJobs.length ? (
              file.scheduledJobs.map((job) => (
                <ScheduleEditor
                  key={job.id}
                  job={job}
                  onSaved={() => {
                    onScheduleChanged();
                    refreshHistory((value) => value + 1);
                  }}
                />
              ))
            ) : (
              <p className="text-muted-foreground m-0 text-xs">
                {t("unscheduled")}
              </p>
            )}
          </div>
        </TabsContent>
      </Tabs>
      <div className="mt-auto flex min-w-0 flex-wrap items-center gap-[6px] border-t border-solid border-border pt-3">
        {ready && (
          <Button
            size="sm"
            asChild
            className="px-2 flex-1"
            aria-label={t("newPublish")}
          >
            <Link
              href={`/publish?${new URLSearchParams({ mediaId: file.id })}`}
              prefetch={false}
            >
              {t("compose")}
            </Link>
          </Button>
        )}
        {ready && <DownloadMedia file={file} />}
        <Button
          size="icon"
          variant="outline"
          className="size-[36px]"
          aria-label={t("delete")}
          title={t("delete")}
          disabled={file.status === mediaFileStatusSchema.enum.deleting}
          ref={deleteTrigger}
          onClick={() => setConfirmation("open")}
        >
          <IconTrash size={17} />
        </Button>
      </div>
    </div>
  );
  return (
    <>
      {docked ? (
        <aside
          aria-label={t("details")}
          className="scrollbar-none sticky top-[calc(var(--app-shell-header-offset)+1rem)] max-h-[calc(100dvh-var(--app-shell-header-offset)-2rem)] min-w-0 overflow-auto overscroll-contain rounded-control border border-solid border-border bg-panel p-4 [&_*]:focus-visible:scroll-mt-4 [&_*]:focus-visible:scroll-mb-28 [&_input]:max-w-full [&_select]:max-w-full [&_[aria-current=page]]:max-w-full [&_[aria-current=page]]:overflow-x-auto [&_[role=tablist]]:max-w-full"
        >
          {content}
        </aside>
      ) : (
        <OverlayPanel
          sheet
          closeLabel={t("closeDetails")}
          open={true}
          onClose={() => {
            if (!confirm) onClose();
          }}
          size="lg"
          title={t("details")}
          dismissOnEscape={false}
          onKeyDown={(event) => {
            if (
              !confirm &&
              event.key === "Escape" &&
              event.target instanceof Node &&
              event.currentTarget.contains(event.target) &&
              !event.nativeEvent.isComposing
            )
              onClose();
          }}
        >
          {content}
        </OverlayPanel>
      )}
      <OverlayPanel
        open={confirm}
        initialFocusRef={cancelDeletion}
        onAfterClose={() => deleteTrigger.current?.focus()}
        onClose={closeConfirm}
        title={t("confirmTitle")}
        showCloseButton={false}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <p className="m-0 text-sm [overflow-wrap:anywhere]">
            {t("confirmText", { filename: file.originalFilename })}
          </p>
          <p
            className="text-muted-foreground m-0 text-xs"
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {t("confirmImpact", {
              size: formatBytes(file.sizeBytes, locale),
              scheduled: file.scheduledJobs.length,
            })}
          </p>
          {deletion.error === ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS ? (
            <BusinessErrorHint />
          ) : (
            <BusinessError error={deletion.error} />
          )}
          <div className="justify-end flex min-w-0 flex-wrap items-center gap-4">
            <Button
              variant="outline"
              ref={cancelDeletion}
              disabled={deletion.pending}
              onClick={closeConfirm}
            >
              {t("cancelDeletion")}
            </Button>
            <Button
              disabled={deletion.pending}
              aria-busy={deletion.pending}
              onClick={() =>
                void deletion.run(async () => {
                  await workspaceRequest(
                    `/api/media/${encodeURIComponent(file.id)}`,
                    z.null(),
                    { method: "DELETE" },
                  );
                  onDeleted();
                })
              }
            >
              {deletion.pending && (
                <IconLoader
                  aria-hidden
                  size={14}
                  className="motion-safe:animate-spin"
                />
              )}
              {t("confirmDelete")}
            </Button>
          </div>
        </div>
      </OverlayPanel>
    </>
  );
}

function BusinessErrorHint() {
  const t = useTranslations("Media");
  return (
    <p className="text-muted-foreground m-0 text-sm" role="alert">
      {t("activePublication")}
    </p>
  );
}

export type ScheduleSnapshot = {
  scheduledAt: string;
  timeZone: string;
  version: number;
};

export function scheduleSnapshotFromJob(
  job: Pick<
    MediaListItem["scheduledJobs"][number],
    "scheduledAt" | "scheduleTimeZone" | "version"
  >,
  displayZone: string,
): ScheduleSnapshot {
  return {
    scheduledAt: job.scheduledAt,
    timeZone: job.scheduleTimeZone ?? displayZone,
    version: job.version,
  };
}

export function scheduleValueFromSnapshot(
  snapshot: ScheduleSnapshot,
): ScheduleValue {
  const instant = new Date(snapshot.scheduledAt);
  return {
    date: calendarDate(instant, snapshot.timeZone),
    time: calendarClock(instant, snapshot.timeZone),
  };
}

export function isSameScheduleSnapshot(
  a: ScheduleSnapshot,
  b: ScheduleSnapshot,
) {
  return (
    a.version === b.version &&
    a.scheduledAt === b.scheduledAt &&
    a.timeZone === b.timeZone
  );
}

function ScheduleEditor({
  job,
  onSaved,
}: {
  job: MediaListItem["scheduledJobs"][number];
  onSaved: () => void;
}) {
  const t = useTranslations("Media");
  const common = useTranslations("Business");
  const { zone: displayZone } = useDisplayDates();
  const latest = scheduleSnapshotFromJob(job, displayZone);
  const action = useWorkspaceAction();
  const [baseline, setBaseline] = useState<ScheduleSnapshot>(latest);
  const [date, setDate] = useState<ScheduleValue>(() =>
    scheduleValueFromSnapshot(latest),
  );
  const [dirty, setDirty] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [saved, setSaved] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  const remoteChanged = !isSameScheduleSnapshot(baseline, latest);
  if (remoteChanged && !dirty && !action.pending) {
    setBaseline(latest);
    setDate(scheduleValueFromSnapshot(latest));
    setSaved(false);
    setInvalid(false);
  }

  useEffect(() => {
    if (action.error) errorRef.current?.focus();
  }, [action.error]);

  const current = new Date(baseline.scheduledAt);
  const selected =
    date.date && date.time
      ? resolveCalendarTime(date.date, date.time, baseline.timeZone)
      : undefined;
  const unchanged =
    selected?.kind === "valid" &&
    selected.instant.getTime() === current.getTime();

  function applyLatest() {
    setBaseline(latest);
    setDate(scheduleValueFromSnapshot(latest));
    setDirty(false);
    setInvalid(false);
    setSaved(false);
    action.clear();
  }

  function save() {
    if (
      selected?.kind !== "valid" ||
      selected.instant.getTime() < Date.now() + minimumScheduleLeadMs
    ) {
      setInvalid(true);
      return;
    }
    const input = publishCalendarRescheduleSchema.safeParse({
      expectedVersion: baseline.version,
      scheduleTimeZone: baseline.timeZone,
      scheduledAt: selected.scheduledAt,
    });
    if (!input.success) {
      setInvalid(true);
      return;
    }
    void action.run(async () => {
      const result = await workspaceRequest(
        `/api/publish/${encodeURIComponent(job.id)}`,
        publishRescheduleResultSchema,
        jsonMutation("PATCH", input.data),
      );
      if (result.target.scheduledAt) {
        const nextSnapshot: ScheduleSnapshot = {
          scheduledAt: result.target.scheduledAt,
          timeZone: result.target.scheduleTimeZone ?? baseline.timeZone,
          version: result.target.version,
        };
        setBaseline(nextSnapshot);
        setDate(scheduleValueFromSnapshot(nextSnapshot));
      }
      setDirty(false);
      setSaved(true);
      onSaved();
    });
  }

  return (
    <Card className="p-3 overflow-hidden rounded-control">
      <div className="gap-3 flex min-w-0 flex-col">
        {job.targetAccounts.map((account) => (
          <p
            className="font-semibold line-clamp-2 m-0 text-sm"
            key={account.id}
          >
            {account.displayName} · {common(`platforms.${account.platform}`)}
          </p>
        ))}
        <ScheduleField
          value={date}
          timeZone={baseline.timeZone}
          resolvedInstant={
            selected?.kind === "valid" ? selected.instant : undefined
          }
          invalid={invalid}
          disabled={action.pending}
          onChange={(value) => {
            setDate(value);
            setDirty(true);
            setInvalid(false);
            setSaved(false);
            action.clear();
          }}
        />
        {remoteChanged && dirty && (
          <div
            role="status"
            className="flex min-w-0 flex-col gap-2 rounded-control border border-solid border-border bg-muted p-2.5 text-xs"
          >
            <span>{t("scheduleChanged")}</span>
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={action.pending}
                onClick={applyLatest}
              >
                {t("useLatestSchedule")}
              </Button>
            </div>
          </div>
        )}
        <div ref={errorRef} tabIndex={-1} className="outline-none">
          <BusinessError error={action.error} />
        </div>
        {saved && <BusinessNotice>{t("scheduleSaved")}</BusinessNotice>}
        <div className="justify-end flex min-w-0 flex-wrap items-center gap-4">
          <Button
            disabled={saved || unchanged || action.pending}
            aria-busy={action.pending}
            size="sm"
            variant="outline"
            className="text-xs"
            onClick={save}
          >
            {action.pending && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {t("saveSchedule")}
          </Button>
        </div>
      </div>
    </Card>
  );
}
