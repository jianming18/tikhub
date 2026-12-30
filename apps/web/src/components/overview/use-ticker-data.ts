"use client";

import { type OverviewData, overviewSchema } from "@tikhub/shared";
import { useEffect, useState } from "react";
import { fetchApi } from "@/lib/api-fetch";
import type { WorkspaceError } from "@/lib/workspace-api";
import { nextUtcHour, retryDelay } from "./ticker-schedule";

type TickerState = {
  data: OverviewData | null;
  error: WorkspaceError | null;
  nextAt: number | null;
  loading: boolean;
};

export function useTickerData(userId: string | null): TickerState {
  const [state, setState] = useState<TickerState>({
    data: null,
    error: null,
    nextAt: null,
    loading: Boolean(userId),
  });

  useEffect(() => {
    if (!userId) {
      setState({ data: null, error: null, nextAt: null, loading: false });
      return;
    }
    setState({ data: null, error: null, nextAt: null, loading: true });
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let attempt = 0;
    let target: number | null = null;
    let targetKind: "hour" | "retry" = "hour";
    let running = false;

    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    const schedule = (at: number, kind: "hour" | "retry") => {
      clearTimer();
      target = at;
      targetKind = kind;
      if (document.visibilityState !== "hidden") {
        timer = setTimeout(
          () => {
            timer = undefined;
            void run();
          },
          Math.max(0, at - Date.now()),
        );
      }
    };
    const fail = (code: WorkspaceError) => {
      const at = Date.now() + retryDelay(attempt);
      attempt += 1;
      setState((current) => ({
        ...current,
        error: code,
        loading: false,
        nextAt: at,
      }));
      schedule(at, "retry");
    };
    async function run() {
      if (cancelled || running) return;
      if (document.visibilityState === "hidden") {
        if (target !== null) schedule(target, targetKind);
        return;
      }
      clearTimer();
      running = true;
      controller = new AbortController();
      try {
        const result = await fetchApi("/api/overview", overviewSchema, {
          signal: controller.signal,
        });
        if (cancelled) return;
        if (result.ok) {
          attempt = 0;
          const next = nextUtcHour(Date.now());
          setState({
            data: result.data,
            error: null,
            loading: false,
            nextAt: next,
          });
          schedule(next, "hour");
        } else {
          fail(result.error.code);
        }
      } catch {
        if (cancelled || controller?.signal.aborted) return;
        fail("NETWORK");
      } finally {
        running = false;
      }
    }
    const onVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        clearTimer();
        return;
      }
      const now = Date.now();
      if (target === null || now >= target) void run();
      else schedule(target, targetKind);
    };
    document.addEventListener("visibilitychange", onVisibility);
    void run();
    return () => {
      cancelled = true;
      clearTimer();
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [userId]);

  return state;
}
