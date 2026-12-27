"use client";

import { inspectionSchema, jobStatusSchema } from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/shadcn/button";
import type { TransferControl } from "@/lib/multipart-upload";
import { formatBytes } from "@/lib/overview-format";
import { workspaceRequest } from "@/lib/workspace-api";

export function TransferStatus({
  control,
  progress,
  size,
}: {
  control: TransferControl;
  progress: number;
  size: number;
}) {
  const t = useTranslations("Publish");
  const locale = useLocale();
  const paused = useSyncExternalStore(
    control.subscribe,
    control.getPaused,
    control.getPaused,
  );
  const [rate, setRate] = useState<number>();
  const sample = useRef<{ time: number; progress: number }>(undefined);
  useEffect(() => {
    const time = performance.now();
    const previous = sample.current;
    if (paused || !previous || progress < previous.progress) {
      setRate(undefined);
      sample.current = paused ? undefined : { time, progress };
    } else if (progress > previous.progress && time - previous.time >= 400) {
      setRate(
        ((progress - previous.progress) * size * 10) / (time - previous.time),
      );
      sample.current = { time, progress };
    }
  }, [size, progress, paused]);
  return (
    <div className="flex min-w-0 items-center flex-wrap gap-2">
      {progress < 100 && (
        <Button size="sm" variant="outline" onClick={control.toggle}>
          {t(paused ? "resumeUpload" : "pauseUpload")}
        </Button>
      )}
      <div className="m-0 text-xs text-muted-foreground">
        {progress >= 100
          ? t("confirmingUpload")
          : paused
            ? t("pausedUpload")
            : rate
              ? t("uploadRate", {
                  speed: formatBytes(rate, locale),
                  seconds: Math.ceil(((100 - progress) * size) / 100 / rate),
                })
              : t("preparingUpload")}
      </div>
    </div>
  );
}

export function InspectionStatus({
  id,
  refresh,
}: {
  id: string;
  refresh: () => void;
}) {
  const t = useTranslations("Publish");
  const [message, setMessage] = useState("inspecting");
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const state = jobStatusSchema.enum;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const until = Date.now() + 20 * 60_000;
    async function check() {
      try {
        const result = await workspaceRequest(
          `/api/media/${encodeURIComponent(id)}/inspection`,
          inspectionSchema,
          { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) },
        );
        if (signal.aborted) return;
        failures = 0;
        if (result.status !== state.queued && result.status !== state.running) {
          setMessage(
            result.status === state.succeeded
              ? result.hasCover
                ? "inspected"
                : "noGeneratedCover"
              : "inspectionUnavailable",
          );
          latest.current();
          return;
        }
      } catch {
        if (signal.aborted) return;
        failures++;
      }
      if (failures >= 5 || Date.now() >= until) {
        setMessage("inspectionUnknown");
        return;
      }
      timer = setTimeout(check, Math.min(30000, 2000 * 2 ** failures));
    }
    setMessage("inspecting");
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id]);
  return (
    <div className="m-0 text-xs text-muted-foreground" role="status">
      {t(message)}
    </div>
  );
}
