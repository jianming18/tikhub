import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "box-border w-full min-w-0 rounded-control border border-solid border-border bg-panel px-3 text-sm text-foreground hover:border-hover focus:border-focus read-only:bg-muted disabled:opacity-50 aria-invalid:border-focus h-9",
        className,
      )}
      {...props}
    />
  );
}
