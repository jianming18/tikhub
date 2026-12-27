"use client";
import * as R from "@radix-ui/react-radio-group";
import { IconCheck } from "@tabler/icons-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function RadioGroupRoot({
  className,
  ...props
}: ComponentProps<typeof R.Root>) {
  return <R.Root className={cn("grid gap-2", className)} {...props} />;
}

export function RadioGroupItem({
  className,
  indicator = "dot",
  ...props
}: ComponentProps<typeof R.Item> & { indicator?: "dot" | "check" }) {
  return (
    <R.Item
      className={cn(
        indicator === "check"
          ? "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border border-solid border-border bg-panel text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary"
          : "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-solid border-border bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary",
        className,
      )}
      {...props}
    >
      {indicator === "check" ? (
        <R.Indicator className="flex items-center justify-center text-current">
          <IconCheck size={12} stroke={2.5} aria-hidden />
        </R.Indicator>
      ) : (
        <R.Indicator className="size-2 rounded-full bg-primary" />
      )}
    </R.Item>
  );
}

export function SegmentedGroup({
  className,
  ...props
}: ComponentProps<typeof R.Root>) {
  return (
    <R.Root
      orientation="horizontal"
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-control bg-muted p-1",
        className,
      )}
      {...props}
    />
  );
}

export function SegmentedItem({
  className,
  ...props
}: ComponentProps<typeof R.Item>) {
  return (
    <R.Item
      className={cn(
        "cursor-pointer rounded-control border-0 bg-transparent px-3 py-1 text-xs text-muted-foreground data-[state=checked]:bg-panel data-[state=checked]:font-semibold data-[state=checked]:text-foreground data-[state=checked]:shadow-panel disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
