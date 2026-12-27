"use client";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
import { DialogContent } from "./dialog";

export function SheetContent({
  side = "right",
  className,
  ...props
}: ComponentProps<typeof DialogContent> & { side?: "right" | "left" }) {
  return (
    <DialogContent
      className={cn(
        "top-0 h-dvh max-h-none translate-x-0 translate-y-0 rounded-none",
        side === "right" ? "right-0 left-auto" : "left-0",
        className,
      )}
      {...props}
    />
  );
}
