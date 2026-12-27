import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-panel border border-solid border-border bg-panel text-foreground shadow-panel",
        className,
      )}
      {...props}
    />
  );
}
