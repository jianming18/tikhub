"use client";

import { IconArrowDown, IconArrowUp, IconTrash } from "@tabler/icons-react";
import {
  type Tour,
  type TourContent,
  tourImageTypes,
  tourLimits,
  tourSchema,
  tourUrl,
  tourVideoType,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { formatDuration } from "@/components/media/media-duration";
import { Button } from "@/components/shadcn/button";
import { InputField } from "@/components/shadcn/editor-fields";
import { FilePicker } from "@/components/shadcn/file-picker";
import { FeatureSwitch, FormActions } from "@/components/shadcn/form-actions";
import { RemoteImage } from "@/components/shadcn/workspace-elements";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { reportClientError } from "@/lib/client-errors";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";
import { SettingsSection } from "./settings-section";
import { TourUploadError, tourPath, uploadTourFile } from "./tour-upload";

type Video = NonNullable<TourContent["video"]>;
type Upload = (
  label: string,
  accept: readonly string[],
  apply: (file: { id: string; duration: number }) => void,
) => React.ReactNode;

export function AdminTour({ initial }: { initial: Tour }) {
  return (
    <div id="settings-tour" tabIndex={-1}>
      <SettingsSection>
        <Editor initial={initial} />
      </SettingsSection>
    </div>
  );
}

function Editor({ initial }: { initial: Tour }) {
  const t = useTranslations("Home.tour");
  const common = useTranslations("Business");
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [notice, setNotice] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const action = useWorkspaceAction();
  const [uploading, setUploading] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  function resetFeedback() {
    action.clear();
    setNotice(false);
    setInvalid(false);
  }
  function change(patch: Partial<Tour>) {
    resetFeedback();
    setDraft((current) => ({ ...current, ...patch }));
  }
  function update(patch: Partial<TourContent>) {
    change(patch);
  }
  const upload: Upload = (label, accept, apply) => (
    <FilePicker
      accept={accept.join(",")}
      onChange={(file) => {
        if (!file) return;
        resetFeedback();
        setUploading(true);
        void action
          .run(async () => {
            try {
              apply(await uploadTourFile(file, accept));
            } catch (error) {
              if (error instanceof TourUploadError) {
                reportClientError("VALIDATION", "admin");
                setInvalid(true);
                return;
              }
              throw error;
            }
          })
          .finally(() => setUploading(false));
      }}
    >
      {(props) => (
        <Button
          {...props}
          size="sm"
          variant="outline"
          disabled={action.pending}
        >
          {label}
        </Button>
      )}
    </FilePicker>
  );
  function save() {
    resetFeedback();
    void action.run(async () => {
      const next = await workspaceRequest(
        tourPath,
        tourSchema,
        jsonMutation("PUT", draft),
      );
      setSaved(next);
      setDraft(next);
      setNotice(true);
    });
  }
  return (
    <div className="flex min-w-0 flex-col gap-4 [&_button]:max-w-full">
      <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
        <div className="min-w-0 border-b border-solid border-border pb-3">
          <h3 className="m-0 text-base font-semibold leading-normal">
            {t("heading")}
          </h3>
          <p className="m-0 mt-1 text-xs text-muted-foreground">
            {t("description")}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid min-w-0 grid-cols-1 gap-4">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 items-center flex-wrap justify-between gap-4">
                <h4 className="m-0 text-sm font-medium">{t("video")}</h4>
                <FeatureSwitch
                  label={t("showVideo")}
                  active={saved.showVideo}
                  checked={draft.showVideo}
                  disabled={action.pending}
                  onCheckedChange={() =>
                    change({ showVideo: !draft.showVideo })
                  }
                />
              </div>
              <div className="m-0 text-xs text-muted-foreground">
                {t("videoHint")}
              </div>
              <VideoEditor
                video={draft.video}
                set={(video) => update({ video })}
                upload={upload}
                busy={action.pending}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-2 border-t border-solid border-border pt-3">
              <div className="flex min-w-0 items-center flex-wrap justify-between gap-4">
                <h4 className="m-0 text-sm font-medium">{t("screens")}</h4>
                <FeatureSwitch
                  label={t("showScreens")}
                  active={saved.showScreens}
                  checked={draft.showScreens}
                  disabled={action.pending}
                  onCheckedChange={() =>
                    change({ showScreens: !draft.showScreens })
                  }
                />
              </div>
              <div className="m-0 text-xs text-muted-foreground">
                {t("imageHint")}
              </div>
              <Screens
                screens={draft.screens}
                set={(screens) => update({ screens })}
                busy={action.pending}
                upload={upload}
              />
            </div>
          </div>
          {invalid && (
            <div className="text-sm text-destructive" role="alert">
              {t("badFile")}
            </div>
          )}
          {action.error && (
            <div role="alert">
              <BusinessError
                title={
                  common.has(`errors.${action.error}`)
                    ? common(`errors.${action.error}`)
                    : common("errors.INTERNAL_ERROR")
                }
                error={action.error}
              />
            </div>
          )}
          {!action.error && notice && (
            <BusinessNotice>{t("saved")}</BusinessNotice>
          )}
          <FormActions>
            <Button
              aria-busy={action.pending && !uploading}
              disabled={
                !dirty || action.pending || !!(action.pending && !uploading)
              }
              onClick={save}
            >
              {t("save")}
            </Button>
            {(dirty || invalid || !!action.error) && (
              <Button
                variant="outline"
                disabled={action.pending}
                onClick={() => {
                  resetFeedback();
                  setDraft(saved);
                }}
              >
                {t("reset")}
              </Button>
            )}
            {(uploading || dirty) && (
              <div className="m-0 text-sm" role="status">
                {t(uploading ? "uploading" : "pending")}
              </div>
            )}
          </FormActions>
        </div>
      </div>
    </div>
  );
}

function VideoEditor({
  video,
  set,
  upload,
  busy,
}: {
  video?: Video;
  set: (v?: Video) => void;
  upload: Upload;
  busy: boolean;
}) {
  const t = useTranslations("Home.tour");
  const [failed, setFailed] = useState<string>();
  return (
    <>
      {video && (
        <>
          {/* biome-ignore lint/a11y/useMediaCaption: Product tour videos do not use external caption tracks. */}
          <video
            className="max-h-72 w-full rounded-control bg-muted"
            controls
            preload="metadata"
            key={video.id}
            src={tourUrl(video.id, true)}
            poster={video.poster ? tourUrl(video.poster, true) : undefined}
            onError={() => {
              setFailed(video.id);
              reportClientError("CLIENT_ERROR", "admin");
            }}
          />
          {failed === video.id && (
            <div className="m-0 text-sm" role="alert">
              {t("previewError")}
            </div>
          )}
        </>
      )}
      <div className="flex min-w-0 items-center flex-wrap gap-2">
        {upload(t(video ? "replace" : "addVideo"), [tourVideoType], (file) =>
          set({ ...video, ...file }),
        )}
        {video && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => set()}
            >
              {t("remove")}
            </Button>
            <div className="m-0 text-xs">{formatDuration(video.duration)}</div>
          </>
        )}
      </div>
      {video && (
        <div className="flex min-w-0 items-center flex-wrap justify-between gap-2">
          <div className="m-0 text-xs">{t("poster")}</div>
          {video.poster && (
            <RemoteImage
              style={{ width: 70, height: 42 }}
              className="object-contain"
              src={tourUrl(video.poster, true)}
              alt={t("poster")}
            />
          )}
          <div className="flex min-w-0 items-center flex-wrap gap-[4px]">
            {upload(
              video.poster ? t("replace") : t("poster"),
              tourImageTypes,
              (file) => set({ ...video, poster: file.id }),
            )}
            {video.poster && (
              <Button
                size="icon"
                variant="ghost"
                aria-label={`${t("remove")} ${t("poster")}`}
                disabled={busy}
                onClick={() => set({ ...video, poster: undefined })}
              >
                <IconTrash size={16} />
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
function Screens({
  screens,
  set,
  upload,
  busy,
}: {
  screens: TourContent["screens"];
  set: (v: TourContent["screens"]) => void;
  upload: Upload;
  busy: boolean;
}) {
  const t = useTranslations("Home.tour");
  function move(from: number, to: number) {
    const next = screens.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    set(next);
  }
  return (
    <>
      {screens.map((item, index) => {
        const name = t("screen", { index: index + 1 });
        return (
          <div
            className="flex min-w-0 flex-wrap items-center gap-2 border-b border-solid border-border py-2.5"
            key={item.id}
          >
            <RemoteImage
              style={{ width: 96, height: 70 }}
              className="object-contain"
              src={tourUrl(item.id, true)}
              alt={item.title || name}
            />
            <div
              style={{ minWidth: 0 }}
              className="flex min-w-0 flex-col gap-2 flex-1"
            >
              <InputField
                aria-label={`${t("caption")} ${index + 1}`}
                placeholder={name}
                value={item.title}
                maxLength={48}
                disabled={busy}
                onChange={(event) =>
                  set(
                    screens.with(index, {
                      ...item,
                      title: event.currentTarget.value,
                    }),
                  )
                }
              />
              <div className="flex min-w-0 items-center flex-wrap gap-[4px]">
                {upload(t("replace"), tourImageTypes, (file) =>
                  set(screens.with(index, { ...item, id: file.id })),
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`${t("up")} ${name}`}
                  disabled={busy || !index}
                  onClick={() => move(index, index - 1)}
                >
                  <IconArrowUp size={16} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`${t("down")} ${name}`}
                  disabled={busy || index === screens.length - 1}
                  onClick={() => move(index, index + 1)}
                >
                  <IconArrowDown size={16} />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`${t("remove")} ${name}`}
                  disabled={busy}
                  onClick={() => set(screens.filter((s) => s.id !== item.id))}
                >
                  <IconTrash size={16} />
                </Button>
              </div>
            </div>
          </div>
        );
      })}
      {screens.length < tourLimits.screens && (
        <div className="flex min-w-0 items-center flex-wrap gap-4">
          {upload(t("addScreen"), tourImageTypes, (file) =>
            set([...screens, { id: file.id, title: "" }]),
          )}
        </div>
      )}
    </>
  );
}
