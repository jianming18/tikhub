import { Slot } from "@radix-ui/react-slot";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

const variants = {
  default: "bg-primary text-primary-foreground hover:bg-focus",
  outline:
    "border-border bg-panel text-foreground hover:border-hover hover:bg-selected",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  destructive: "bg-foreground text-primary-foreground hover:bg-focus",
};
const sizes = { default: "h-9 px-4", sm: "h-8 px-3", icon: "size-9 p-0" };
export function Button({
  variant = "default",
  size = "default",
  asChild,
  className,
  type,
  ...props
}: ComponentProps<"button"> & {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  asChild?: boolean;
}) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      type={asChild ? type : (type ?? "button")}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control border border-solid border-transparent text-sm font-medium no-underline disabled:cursor-not-allowed disabled:opacity-50",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
