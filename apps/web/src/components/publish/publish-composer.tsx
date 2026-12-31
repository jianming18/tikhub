"use client";

import {
  canSelectForPublishing,
  ERROR_CODES,
  type MediaFile,
  mediaFileStatusSchema,
  overviewRangeSchema,
  type PublishTarget,
  type SocialAccount,
  trendResultSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { PublishActivity } from "@/components/analytics/publish-activity";
import { SegmentedGroup, SegmentedItem } from "@/components/shadcn/radio-group";
import { BusinessError } from "@/components/workspace/workspace-ui";
import { useDevSession } from "@/lib/dev-session";
import { useDisplayDates } from "@/lib/display-preferences";
import { useWorkspaceQuery, type WorkspaceError } from "@/lib/workspace-api";

import type { CalendarSlot } from "./calendar/calendar-event";
import { useCoverPreview } from "./cover-picker";
import { applyCover } from "./cover-upload";
import { EditorActions, remainingRows } from "./editor-actions";
import { MediaPicker } from "./media-picker";
import { PlatformCards } from "./platform-cards";
import {
  type EditorRow,
  newRow,
  recordCopyEdits,
  rowsFromTargets,
} from "./publish-editor-model";
import { TargetEditor } from "./target-editor";
import { TargetPreview } from "./target-preview";
import { TimingFields } from "./timing-fields";
import { usePublishSubmit } from "./use-publish-submit";

type Props = {
  accounts: SocialAccount[];
  aiEnabled?: boolean;
  initialAccountId?: string | null;
  seed?: PublishTarget[];
  slot?: CalendarSlot;
  onChange: () => void;
  onSubmitted: (targets: PublishTarget[]) => void;
};

export function PublishComposer({
  requested,
  ...props
}: Props & {
  requested: {
    data?: MediaFile;
    loading: boolean;
    error?: WorkspaceError;
    reload: () => void;
  };
}) {
  const initial =
    requested.data?.status === mediaFileStatusSchema.enum.ready
      ? requested.data
      : undefined;
  if (requested.loading && !requested.data)
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <BusinessError error={requested.error} />
      </div>
    );
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BusinessError
        error={
          requested.error ??
          (requested.data && !initial
            ? ERROR_CODES.INVALID_STATE_TRANSITION
            : undefined)
        }
      />
      <Composer key={initial?.id ?? "empty"} {...props} initial={initial} />
    </div>
  );
}

function Composer({
  aiEnabled,
  accounts,
  seed,
  initialAccountId,
  initial,
  slot,
  onChange,
  onSubmitted,
}: Props & { initial?: MediaFile }) {
  const t = useTranslations("Publish");
  const { userId, profile, profileError, retryProfile } = useDevSession();
  const { zone } = useDisplayDates();
  const activity = useWorkspaceQuery(
    userId
      ? `/api/analytics/trends?${new URLSearchParams({
          range: overviewRangeSchema.enum["30d"],
          accounts: "end",
          activity: "1",
          timeZone: zone,
        })}`
      : null,
    trendResultSchema,
  );

  const [file, setFile] = useState<File | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState("edit");
  const [media, setMedia] = useState(initial ?? null);
  const [pickerVersion, setPickerVersion] = useState(0);
  const [row, setRow] = useState<EditorRow>(() => {
    const row =
      rowsFromTargets(seed ?? [])[0] ??
      newRow(initial?.id ?? "", initial?.originalFilename);
    if (
      !seed &&
      initialAccountId &&
      accounts.some(
        (a) => a.id === initialAccountId && canSelectForPublishing(a),
      )
    ) {
      row.form.accountIds = [initialAccountId];
      row.form.edited.accounts = true;
    }
    return slot
      ? {
          ...row,
          form: {
            ...row.form,
            timing: {
              timing: "scheduled",
              date: { date: slot.date, time: slot.time },
              timeZone: slot.timeZone,
            },
          },
        }
      : row;
  });
  function editForm(form: EditorRow["form"]) {
    setRow((previous) =>
      recordCopyEdits(previous, { ...previous, form }, accounts),
    );
  }

  const cover = useCoverPreview(file, media);
  const operation = usePublishSubmit(onChange);
  if (!profile)
    return profileError ? <BusinessError error={profileError} /> : null;
  const maxFileSizeBytes = profile.quotaTier?.maxFileSizeBytes;
  const rows = row.mediaId
    ? [{ ...row, filename: media?.originalFilename ?? row.filename }]
    : [];
  const selectedAccounts = accounts.filter((account) =>
    row.form.accountIds.includes(account.id),
  );
  const accountOwnerIds = [
    ...new Set(
      selectedAccounts.flatMap((account) =>
        account.owner ? [account.owner.id] : [],
      ),
    ),
  ];
  const uploadOwnerId =
    accountOwnerIds.length === 1 ? accountOwnerIds[0] : undefined;
  const mixedOwners =
    accountOwnerIds.length > 1 ||
    (Boolean(media?.userId) &&
      accountOwnerIds.some((id) => id !== media?.userId));
  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <SegmentedGroup
        aria-label={t("sections")}
        className="min-[75em]:hidden"
        value={view}
        onValueChange={setView}
      >
        {[
          { value: "edit", label: t("editView") },
          { value: "preview", label: t("videoPreview") },
        ].map((item) => (
          <SegmentedItem key={item.value} value={item.value}>
            {item.label}
          </SegmentedItem>
        ))}
      </SegmentedGroup>
      <div className="flex w-full min-w-0 flex-col gap-4 min-[75em]:h-[calc(100dvh-var(--app-shell-header-offset,0px)-3rem)]">
        <div
          className="group/wb flex min-h-0 min-w-0 flex-1 flex-col gap-4 min-[75em]:grid min-[75em]:grid-cols-[260px_auto_minmax(0,1fr)]"
          data-view={view}
        >
          <fieldset
            className="m-0 flex min-w-0 border-0 p-0 group-data-[view=preview]/wb:max-[75em]:hidden min-[75em]:self-stretch"
            disabled={operation.pending}
          >
            <PlatformCards
              accounts={accounts}
              form={row.form}
              onChange={editForm}
            />
          </fieldset>
          <div className="scrollbar-none flex min-h-0 min-w-0 flex-col items-center overflow-y-auto overscroll-contain [overflow-wrap:anywhere] max-[74.99em]:flex-1 group-data-[view=edit]/wb:max-[75em]:hidden">
            <TargetPreview
              selected={selected}
              setSelected={setSelected}
              poster={cover.poster}
              accounts={accounts}
              form={row.form}
              file={file}
              mediaId={media?.id}
              clearDisabled={operation.pending}
              onClear={() => {
                operation.reset();
                setFile(null);
                setMedia(null);
                setPickerVersion((value) => value + 1);
                setRow((previous) => ({
                  ...previous,
                  form: applyCover(previous.form, {}),
                  mediaId: "",
                  filename: "",
                }));
              }}
              mediaPicker={
                <fieldset
                  className="m-0 min-w-0 border-0 p-0"
                  disabled={operation.pending}
                >
                  <MediaPicker
                    file={file}
                    setFile={setFile}
                    key={pickerVersion}
                    selected={media}
                    invalid={false}
                    ownerId={uploadOwnerId}
                    onSelect={(next) => {
                      setMedia(next);
                      setRow((previous) => ({
                        ...previous,
                        form: applyCover(previous.form, {}),
                        mediaId: next?.id ?? "",
                        filename: next?.originalFilename ?? "",
                      }));
                    }}
                    onChange={retryProfile}
                    maxFileSize={
                      uploadOwnerId && uploadOwnerId !== profile.user.id
                        ? undefined
                        : maxFileSizeBytes
                    }
                  />
                </fieldset>
              }
            />
            <div className="mt-9 flex w-full shrink-0 flex-col items-center gap-2">
              {mixedOwners && (
                <p
                  className="m-0 text-center text-xs text-negative"
                  role="alert"
                >
                  {t("ownerMismatch")}
                </p>
              )}
              <EditorActions
                schedule={
                  <fieldset
                    data-schedule
                    className="m-0 min-w-0 border-0 p-0"
                    disabled={operation.pending}
                  >
                    <TimingFields
                      compact
                      value={row.form.timing}
                      onChange={(timing) => editForm({ ...row.form, timing })}
                    />
                  </fieldset>
                }
                operation={operation}
                rows={rows}
                accounts={accounts}
                onSubmitted={(targets) => {
                  const [remaining] = remainingRows([row], targets);
                  if (remaining) {
                    setRow(remaining);
                  } else {
                    const empty = newRow("");
                    setFile(null);
                    setMedia(null);
                    setPickerVersion((value) => value + 1);
                    setRow(empty);
                  }
                  onSubmitted(targets);
                }}
              />
            </div>
          </div>
          <div className="scrollbar-none @container min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain min-[75em]:h-full min-[75em]:overflow-hidden [overflow-wrap:anywhere] group-data-[view=preview]/wb:max-[75em]:hidden [&_[role=toolbar]]:rounded-control [&_[role=toolbar]]:border [&_[role=toolbar]]:border-solid [&_[role=toolbar]]:border-border [&_[role=toolbar]]:bg-muted [&_[role=toolbar]]:p-2 [&_[role=switch]]:border-muted-foreground [&_h2]:text-sm [&_input]:scroll-mt-4 [&_input]:scroll-mb-6 [&_button[role=checkbox]]:border-muted-foreground [&_button[role=checkbox][data-state=checked]]:border-transparent [&_button[role=radio]]:border-muted-foreground [&_button[role=radio][data-state=checked]]:border-primary [&_summary]:scroll-mt-4 [&_summary]:scroll-mb-6 [&_textarea]:scroll-mt-4 [&_textarea]:scroll-mb-6 [&_button]:scroll-mt-4 [&_button]:scroll-mb-6">
            <TargetEditor
              disabled={operation.pending}
              form={row.form}
              accounts={accounts}
              ai={aiEnabled}
              activity={
                <PublishActivity
                  activity={activity.data?.analytics?.activity}
                  error={!!activity.error}
                  pending={activity.loading}
                />
              }
              onChange={editForm}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
