"use client";

import {
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconTrash,
  IconTrashOff,
} from "@tabler/icons-react";
import { type MediaListItem, mediaFileStatusSchema } from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatBytes } from "@/lib/overview-format";
import { formatDuration } from "./media-duration";

const status = mediaFileStatusSchema.enum;
const icons = {
  [status.ready]: IconCheck,
  [status.pending_upload]: IconClock,
  [status.deleting]: IconTrash,
  [status.delete_failed]: IconAlertTriangle,
  [status.deleted]: IconTrashOff,
};
export function MediaStatusIcon({ value }: { value: MediaListItem["status"] }) {
  const Icon = icons[value];
  return <Icon size={14} aria-hidden />;
}
export function MediaSpecs({ file }: { file: MediaListItem }) {
  const locale = useLocale();
  const t = useTranslations("Media");
  const governance = useTranslations("Governance");
  const { timestamp } = useDisplayDates();
  const rows = [
    [t("columns.size"), formatBytes(file.sizeBytes, locale)],
    [
      t("columns.duration"),
      file.durationSeconds == null
        ? null
        : formatDuration(file.durationSeconds),
    ],
    [
      t("resolution"),
      file.width && file.height
        ? `${file.width} × ${file.height}`
        : governance("resolutionUnknown"),
    ],
    [t("ratio"), aspectRatio(file)],
    [t("format"), file.mimeType],
    [t("videoCodec"), file.videoCodec],
    [t("audioCodec"), file.audioCodec],
    [t("uploaded"), timestamp(file.createdAt)],
  ] as const;
  return (
    <dl className="m-0 mb-4 text-sm [&>div]:grid [&>div]:grid-cols-[minmax(0,auto)_minmax(0,1fr)] [&>div]:gap-2 [&>div]:py-1 [&_dd]:m-0 [&_dd]:text-right [&_dd]:tabular-nums [&_dt]:text-muted-foreground">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function aspectRatio({ width, height }: MediaListItem) {
  if (!width || !height) return null;
  let a = width,
    b = height;
  while (b) {
    [a, b] = [b, a % b];
  }
  return `${width / a}:${height / a}`;
}
