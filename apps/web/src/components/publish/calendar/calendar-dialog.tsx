"use client";

import {
  type ApiError,
  calendarClock,
  calendarDate,
  ERROR_CODES,
  minimumScheduleLeadMs,
  type PublishCalendarItem,
  publicationSchema,
  publishCalendarItemSchema,
  publishCalendarRescheduleSchema,
  publishRescheduleResultSchema,
  publishScheduleConflictSchema,
  resolveCalendarTime,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { fetchApi } from "@/lib/api-fetch";
import { cn } from "@/lib/cn";
import { useDisplayDates } from "@/lib/display-preferences";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { copyFromTarget } from "../publish-editor-model";
import { ScheduleField } from "../publish-fields";
import { CalendarStatus } from "./calendar-event";
import { rescheduleRefresh } from "./reschedule-result";

const quotaError = z.object({
  quotaUtcDate: z.iso.date(),
  used: z.int().nonnegative(),
  limit: z.int().nonnegative(),
});

export function CalendarDialog({
  item,
  zone,
  onClose,
  onRefresh,
}: {
  item: PublishCalendarItem;
  zone: string;
  onClose: () => void;
  onRefresh: () => void;
}) {
  useOverlayFocus();
  const t = useTranslations("PublishCalendar");
  const common = useTranslations("Business");
  const { timestamp } = useDisplayDates();
  const action = useWorkspaceAction();
  const [record, setRecord] = useState(item);
  const [date, setDate] = useState(() => {
    const instant = new Date(item.scheduledAt);
    return {
      date: calendarDate(instant, zone) as string | null,
      time: calendarClock(instant, zone),
    };
  });
  const [issue, setIssue] = useState<ApiError["error"]>();
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const keepScheduleRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreDeleteFocus = useRef(false);

  useEffect(() => {
    if (confirmDelete) {
      if (!action.pending) keepScheduleRef.current?.focus();
      return;
    }
    if (restoreDeleteFocus.current) {
      restoreDeleteFocus.current = false;
      deleteTriggerRef.current?.focus();
    }
  }, [confirmDelete, action.pending]);
  const canDelete = record.canReschedule;
  const selected = resolveCalendarTime(date.date, date.time, zone);
  const current = new Date(record.scheduledAt);
  const next = selected.kind === "valid" ? selected.instant : null;
  const nextQuota = next ? calendarDate(next, "UTC") : undefined;
  const changed = !!next && next.getTime() !== current.getTime();
  const invalidLead =
    record.canReschedule &&
    !!next &&
    next.getTime() < Date.now() + minimumScheduleLeadMs;
  const clockError = record.canReschedule
    ? selected.kind === "gap"
      ? t("dstGap")
      : selected.kind === "overlap"
        ? t("dstOverlap")
        : undefined
    : undefined;
  const copy = copyFromTarget(record);
  const capacity = quotaError.safeParse(issue?.details).data;
  const errorLabel = (code: string) =>
    common.has(`errors.${code}`)
      ? common(`errors.${code}`)
      : common(`errors.${ERROR_CODES.INTERNAL_ERROR}`);
  const feedback: { text: string; tone: "error" | "success" } | null =
    clockError
      ? { text: clockError, tone: "error" }
      : invalidLead
        ? { text: t("scheduleLead"), tone: "error" }
        : issue?.code === ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS
          ? { text: t("claimed"), tone: "error" }
          : issue?.code === ERROR_CODES.PUBLISH_TARGET_CONFLICT
            ? { text: t("changed"), tone: "error" }
            : issue?.code === ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED &&
                capacity
              ? { text: t("quotaFull", capacity), tone: "error" }
              : issue
                ? { text: errorLabel(issue.code), tone: "error" }
                : action.error
                  ? { text: errorLabel(action.error), tone: "error" }
                  : saved
                    ? { text: t("saved"), tone: "success" }
                    : null;
  const quota = (date: string | null) =>
    date ? t("quotaBadge", { date }) : t("quotaUnavailable");

  function submit() {
    if (
      !record.canReschedule ||
      selected.kind !== "valid" ||
      invalidLead ||
      selected.instant.getTime() === current.getTime()
    )
      return;
    const input = publishCalendarRescheduleSchema.parse({
      scheduledAt: selected.scheduledAt,
      scheduleTimeZone: zone,
      expectedVersion: record.version,
    });
    setSaved(false);
    setIssue(undefined);
    void action.run(async () => {
      const result = await fetchApi(
        `/api/publish/${encodeURIComponent(record.id)}`,
        publishRescheduleResultSchema,
        jsonMutation("PATCH", input),
      );
      if (!result.ok) {
        setIssue(result.error);
        const refresh = rescheduleRefresh(result.error.code);
        if (refresh === "quota") {
          setDate({
            date: calendarDate(current, zone),
            time: calendarClock(current, zone),
          });
          onRefresh();
        }
        if (refresh === "record") {
          const latest = publishScheduleConflictSchema.safeParse(
            result.error.details,
          ).data;
          const status = publishCalendarItemSchema.shape.status.safeParse(
            latest?.status,
          ).data;
          setRecord({
            ...record,
            status: status ?? record.status,
            version: latest?.version ?? record.version,
            scheduledAt: latest?.scheduledAt ?? record.scheduledAt,
            quotaUtcDate: latest?.scheduledAt
              ? calendarDate(new Date(latest.scheduledAt), "UTC")
              : record.quotaUtcDate,
            canReschedule: false,
          });
          onRefresh();
        }
        return;
      }

      const { target } = result.data;
      if (!target.scheduledAt) return;
      setRecord({
        ...record,
        scheduledAt: target.scheduledAt,
        quotaUtcDate: target.quotaUtcDate,
        scheduleTimeZone: target.scheduleTimeZone,
        version: target.version,
      });
      setSaved(true);
      onRefresh();
    });
  }

  function cancelDelete() {
    restoreDeleteFocus.current = true;
    setConfirmDelete(false);
    action.clear();
  }

  function removeSchedule() {
    if (!canDelete) return;
    setSaved(false);
    setIssue(undefined);
    void action.run(async () => {
      await workspaceRequest(
        `/api/publish/${encodeURIComponent(record.id)}/cancel`,
        publicationSchema,
        jsonMutation("POST", {}),
      );
      onRefresh();
      onClose();
    });
  }

  return (
    <OverlayPanel
      size="lg"
      closeLabel={common("close")}
      showCloseButton={!action.pending}
      dismissOnEscape={!confirmDelete && !action.pending}
      dismissOnOutside={!changed && !confirmDelete && !action.pending}
      open
      title={t("details")}
      onClose={() => {
        if (!action.pending) onClose();
      }}
      onKeyDown={(event) => {
        if (
          confirmDelete &&
          !action.pending &&
          event.key === "Escape" &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
          cancelDelete();
        }
      }}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 items-center flex-wrap gap-4">
          <Badge>{common(`platforms.${record.platform}`)}</Badge>
          <CalendarStatus status={record.status} />
        </div>
        <div className="flex min-w-0 flex-col gap-[4px]">
          <div
            className={cn(
              "m-0 whitespace-pre-wrap text-sm font-semibold line-clamp-2 [overflow-wrap:anywhere]",
            )}
            title={record.media.originalFilename}
          >
            {record.media.originalFilename}
          </div>
          <div className="m-0 text-sm">
            {t("accountDetail", {
              account: record.account.displayName,
              username: record.account.username,
            })}
            {record.owner && (
              <span className="text-muted-foreground">
                {" · "}
                {record.owner.name} ({record.owner.email})
              </span>
            )}
          </div>
          <div className="m-0 text-sm tabular-nums" aria-live="polite">
            {changed && next ? (
              <>
                <span className="text-muted-foreground line-through">
                  {t("scheduledDetail", { time: timestamp(current), zone })}
                </span>
                <span className="text-muted-foreground"> → </span>
                <span className="font-semibold">{timestamp(next)}</span>
              </>
            ) : (
              t("scheduledDetail", { time: timestamp(current), zone })
            )}
          </div>
          <div className="m-0 text-sm text-muted-foreground tabular-nums">
            {changed && next && nextQuota !== record.quotaUtcDate ? (
              <>
                <span className="line-through">
                  {quota(record.quotaUtcDate)}
                </span>
                {" → "}
                <span className="font-semibold text-foreground">
                  {quota(nextQuota ?? null)}
                </span>
              </>
            ) : (
              quota(record.quotaUtcDate)
            )}
          </div>
        </div>
        {copy.title && (
          <div
            className={cn(
              "m-0 whitespace-pre-wrap text-sm font-semibold line-clamp-2 [overflow-wrap:anywhere]",
            )}
          >
            {copy.title}
          </div>
        )}
        {copy.description && (
          <div
            className={cn(
              "m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]",
            )}
          >
            {copy.description}
          </div>
        )}
        {!!copy.tags.length && (
          <div
            className={cn(
              "m-0 whitespace-pre-wrap text-xs text-muted-foreground [overflow-wrap:anywhere]",
            )}
          >
            {copy.tags.join(" · ")}
          </div>
        )}
        {record.canReschedule && !confirmDelete && (
          <div className="min-w-0 border-t border-solid border-border pt-4">
            <ScheduleField
              value={date}
              timeZone={zone}
              resolvedInstant={next ?? undefined}
              disabled={action.pending}
              onChange={(value) => {
                setDate(value);
                setSaved(false);
                setIssue(undefined);
                action.clear();
              }}
            />
          </div>
        )}
        {!record.canReschedule && feedback && (
          <div
            role={feedback.tone === "error" ? "alert" : "status"}
            className={cn(
              "text-sm",
              feedback.tone === "error"
                ? "text-negative"
                : "text-muted-foreground",
            )}
          >
            {feedback.text}
          </div>
        )}
        {confirmDelete && canDelete && (
          <div
            data-editor-panel=""
            className="min-w-0 rounded-panel border border-solid border-border bg-panel p-3"
          >
            <div className="flex min-w-0 flex-col gap-3">
              <div className="m-0 text-sm font-semibold" role="alert">
                {t("deleteConfirmTitle")}
              </div>
              <div className="flex min-w-0 items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  {feedback?.tone === "error" && (
                    <span className="text-sm text-negative" role="alert">
                      {feedback.text}
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Button
                    ref={keepScheduleRef}
                    variant="outline"
                    disabled={action.pending}
                    onClick={cancelDelete}
                  >
                    {t("keepSchedule")}
                  </Button>
                  <Button
                    variant="destructive"
                    aria-busy={action.pending}
                    disabled={action.pending}
                    onClick={removeSchedule}
                  >
                    {t("confirmDelete")}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
        {record.canReschedule && !confirmDelete && (
          <div className="flex min-w-0 items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              {feedback && (
                <span
                  role={feedback.tone === "error" ? "alert" : "status"}
                  className={cn(
                    "text-sm",
                    feedback.tone === "error"
                      ? "text-negative"
                      : "text-muted-foreground",
                  )}
                >
                  {feedback.text}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Button
                ref={deleteTriggerRef}
                variant="outline"
                disabled={action.pending}
                onClick={() => {
                  setSaved(false);
                  setIssue(undefined);
                  action.clear();
                  restoreDeleteFocus.current = false;
                  setConfirmDelete(true);
                }}
              >
                {t("deleteSchedule")}
              </Button>
              <Button
                aria-busy={action.pending}
                disabled={!changed || invalidLead || !!action.pending}
                onClick={submit}
              >
                {t("save")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </OverlayPanel>
  );
}
