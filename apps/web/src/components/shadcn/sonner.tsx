"use client";

import { Toaster as SonnerToaster } from "sonner";

export function Toaster() {
  return (
    <SonnerToaster
      position="bottom-right"
      richColors={false}
      toastOptions={{
        style: {
          background: "var(--color-panel-overlay)",
          color: "var(--color-foreground)",
          border: "1px solid var(--color-panel-border-strong)",
          borderRadius: "var(--radius-panel)",
          boxShadow: "var(--shadow-overlay)",
          backdropFilter: "blur(32px) saturate(1.85) brightness(1.06)",
          WebkitBackdropFilter: "blur(32px) saturate(1.85) brightness(1.06)",
        },
        classNames: {
          description: "text-muted-foreground",
          actionButton: "bg-primary text-primary-foreground",
          cancelButton: "bg-muted text-foreground",
        },
      }}
    />
  );
}
