import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export function Badge({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-control bg-muted px-2 py-1 text-xs font-medium text-foreground",
        className,
      )}
      {...props}
    />
  );
}
