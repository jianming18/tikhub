"use client";

import { useLayoutEffect } from "react";

// Restore focus even when conditional rendering unmounts the overlay.
export function useOverlayFocus(opened = true) {
  useLayoutEffect(() => {
    if (!opened) return;
    const trigger = document.activeElement;
    if (!(trigger instanceof HTMLElement) || trigger === document.body) return;
    return () => {
      queueMicrotask(() => {
        if (trigger.isConnected && document.activeElement === document.body)
          trigger.focus({ preventScroll: true });
      });
    };
  }, [opened]);
}
