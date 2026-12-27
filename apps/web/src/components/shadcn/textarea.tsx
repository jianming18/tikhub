import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "box-border w-full min-w-0 rounded-control border border-solid border-border bg-panel px-3 text-sm text-foreground hover:border-hover focus:border-focus read-only:bg-muted disabled:opacity-50 aria-invalid:border-focus min-h-24 resize-y py-2",
        className,
      )}
      {...props}
    />
  );
}
