"use client";

import {
  IconAlertTriangle,
  IconBan,
  IconCheck,
  IconClock,
} from "@tabler/icons-react";
import {
  kpiStatusSchema,
  platformSchema,
  type VideoSummary,
  videoDetailSchema,
  videoMetricSchema,
} from "@tikhub/shared";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/shadcn/badge";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatMetric } from "@/lib/overview-format";
import { useWorkspaceQuery } from "@/lib/workspace-api";
import { formatDuration } from "../media/media-duration";
import { engagementRate } from "./analytics-series";
import {
  CoverageLine,
  InsightState,
  MetricValue,
  PlatformBadge,
} from "./insight-ui";
import { Description } from "./platform-profile-panel";
import { VideoTrends } from "./video-trends";

function DataStatus({ status }: { status: VideoSummary["dataStatus"] }) {
  const t = useTranslations("Insights");
  const Icon =
    status === kpiStatusSchema.enum.available
      ? IconCheck
      : status === kpiStatusSchema.enum.sync_failed
        ? IconAlertTriangle
        : status === kpiStatusSchema.enum.platform_unavailable
          ? IconBan
          : IconClock;
  return (
    <Badge>
      <Icon size={14} aria-hidden />
      {t(`states.${status}`)}
    </Badge>
  );
}

export function VideoDrawer({
  query,
  video,
  onClose,
}: {
  video: VideoSummary | null;
  query?: string;
  onClose: () => void;
}) {
  const t = useTranslations("Insights");
  const common = useTranslations("Business");
  const analytics = useTranslations("Analytics");
  const { timestamp } = useDisplayDates();
  const path = video
    ? `/api/analytics/videos/${encodeURIComponent(video.socialAccountId)}/${encodeURIComponent(video.platformVideoId)}${query ? `?${query}` : ""}`
    : null;
  const details = useWorkspaceQuery(path, videoDetailSchema);
  const current = details.data?.video ?? video;
  return (
    <OverlayPanel
      sheet
      closeLabel={common("close")}
      open={video !== null}
      onClose={onClose}
      size="lg"
      title={t("videoDetails")}
    >
      {current && (
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 flex-wrap items-center gap-4">
            <PlatformBadge platform={current.platform} />
            <p className="font-bold m-0" style={{ overflowWrap: "anywhere" }}>
              {current.title || current.platformVideoId}
            </p>
          </div>
          {current.platformDetails && (
            <VideoMetadata
              info={current.platformDetails}
              title={current.title}
            />
          )}
          <div className="gap-3 flex min-w-0 flex-wrap items-center">
            {current.mediaFileId && (
              <Link
                className="text-focus underline-offset-2 hover:underline"
                href={`/media?file=${encodeURIComponent(current.mediaFileId)}`}
              >
                {t("originalMedia")}
              </Link>
            )}
            {current.publishRecordId && (
              <Link
                className="text-focus underline-offset-2 hover:underline"
                href="/calendar"
              >
                {t("publishRecord")}
              </Link>
            )}
            {current.platformUrl && (
              <a
                className="text-focus underline-offset-2 hover:underline"
                href={current.platformUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("platformLink")}
              </a>
            )}
          </div>
          <InsightState {...details} />
          {details.data && (
            <div className="flex min-w-0 flex-col gap-4">
              <DataStatus status={current.dataStatus} />
              {current.publishedAt && current.publishedAtSource && (
                <p className="text-muted-foreground m-0 text-xs">
                  {analytics("date")} ·{" "}
                  {analytics(`source.${current.publishedAtSource}`)} ·{" "}
                  {timestamp(current.publishedAt)}
                </p>
              )}
              <CoverageLine coverage={details.data.coverage} />
              <p className="font-bold m-0 text-sm">{t("cumulative")}</p>
              <VideoValues metrics={current.metrics} />
              {current.platform === platformSchema.enum.tiktok && (
                <Sharing video={current} />
              )}
              <p className="font-bold m-0 text-sm">
                {t("changeWindow", {
                  from: details.data.from,
                  to: details.data.to,
                })}
              </p>
              <VideoValues metrics={details.data.deltas} />
              <VideoTrends detail={details.data} />
            </div>
          )}
        </div>
      )}
    </OverlayPanel>
  );
}

function VideoValues({ metrics }: { metrics: VideoSummary["metrics"] }) {
  const t = useTranslations("Insights");
  return (
    <div className="grid grid-cols-3 gap-4">
      {videoMetricSchema.options.map((key) => (
        <div className="gap-[4px] flex min-w-0 flex-col" key={key}>
          <p className="text-muted-foreground m-0 text-sm">
            {t(`metrics.${key}`)}
          </p>
          <MetricValue metric={metrics[key]} />
        </div>
      ))}
    </div>
  );
}

function VideoMetadata({
  title,
  info,
}: {
  info: NonNullable<VideoSummary["platformDetails"]>;
  title: VideoSummary["title"];
}) {
  const t = useTranslations("Analytics");
  const description =
    info.description?.trim() === title?.trim() ? null : info.description;
  if (
    !description &&
    info.durationSeconds == null &&
    !(info.width && info.height) &&
    info.isAigc == null
  )
    return null;
  return (
    <div className="gap-[4px] flex min-w-0 flex-col">
      {description && <Description text={description} />}
      <div className="gap-3 flex min-w-0 flex-wrap items-center">
        {info.durationSeconds != null && (
          <p className="m-0 text-sm">
            {t("duration")} · {formatDuration(info.durationSeconds)}
          </p>
        )}
        {info.width && info.height && (
          <p className="m-0 text-sm">
            {info.width} × {info.height}
          </p>
        )}
        {info.isAigc != null && (
          <p className="m-0 text-sm">
            {t(info.isAigc ? "aiMarked" : "aiUnmarked")}
          </p>
        )}
      </div>
    </div>
  );
}
function Sharing({ video }: { video: VideoSummary }) {
  const t = useTranslations("Analytics");
  const i = useTranslations("Insights");
  const format = useFormatter();
  const locale = useLocale();
  const rate = engagementRate(video);
  return (
    <div className="grid grid-cols-3 gap-4">
      <div className="gap-[4px] flex min-w-0 flex-col">
        <p className="text-muted-foreground m-0 text-sm">{t("shares")}</p>
        <p
          className="font-semibold m-0"
          title={video.shares == null ? undefined : format.number(video.shares)}
        >
          {video.shares == null
            ? i(`states.${video.sharesStatus}`)
            : formatMetric(video.shares, locale, true)}
        </p>
      </div>
      <div className="gap-[4px] flex min-w-0 flex-col">
        <p className="text-muted-foreground m-0 text-sm">{t("rate")}</p>
        <p className="font-semibold m-0">
          {rate == null ? "—" : format.number(rate / 100, "percent")}
        </p>
      </div>
    </div>
  );
}
