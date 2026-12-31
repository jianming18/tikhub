"use client";

import { useEffect, useState } from "react";
import { useMediaQueryState } from "@/lib/workspace-hooks";

type TickerKey = "views" | "tiktok" | "youtube";
export type TickerValues = Record<TickerKey, number | null>;
type Tick = { value: number; direction: "up" | "down" };

export function useVirtualTicker(values: TickerValues) {
  const reducedMotion = useMediaQueryState("(prefers-reduced-motion: reduce)");
  const reduced = reducedMotion !== false;
  const [visible, setVisible] = useState(
    () =>
      typeof document === "undefined" || document.visibilityState !== "hidden",
  );
  const [ticks, setTicks] = useState<Partial<Record<TickerKey, Tick>>>({});

  useEffect(() => {
    const onVisibility = () =>
      setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    setTicks({});
    const hasValues = (Object.keys(values) as TickerKey[]).some(
      (key) => values[key] !== null,
    );
    if (reduced || !visible || !hasValues) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let clear: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(tick, 1000 + Math.random() * 2000);
    };
    const tick = () => {
      if (stopped) return;
      const available = (Object.keys(values) as TickerKey[]).filter(
        (key) => values[key] !== null,
      );
      if (available.length) {
        const key = available[Math.floor(Math.random() * available.length)];
        const real = values[key] as number;
        const max = Math.floor(Math.abs(real) * 0.005);
        if (max < 1) {
          schedule();
          return;
        }
        const raw = Math.max(
          1,
          Math.round(Math.abs(real) * (0.002 + Math.random() * 0.003)),
        );
        const magnitude = Math.min(max, raw);
        const direction = Math.random() < 0.5 ? "up" : "down";
        setTicks((active) => ({
          ...active,
          [key]: {
            value: real + (direction === "up" ? magnitude : -magnitude),
            direction,
          },
        }));
        if (clear) clearTimeout(clear);
        clear = setTimeout(() => {
          if (stopped) return;
          setTicks((active) => {
            const next = { ...active };
            delete next[key];
            return next;
          });
        }, 800);
      }
      schedule();
    };
    schedule();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (clear) clearTimeout(clear);
    };
  }, [reduced, visible, values]);

  const display = (key: TickerKey) => {
    const real = values[key];
    if (real === null) return null;
    return ticks[key]?.value ?? real;
  };
  const flash = (key: TickerKey) => ticks[key]?.direction ?? null;
  return { display, flash };
}
