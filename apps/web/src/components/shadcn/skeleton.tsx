import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "rounded-control bg-selected motion-safe:animate-pulse",
        className,
      )}
      {...props}
    />
  );
}
