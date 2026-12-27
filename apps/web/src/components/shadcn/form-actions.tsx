"use client";
import { useTranslations } from "next-intl";
import { type ComponentProps, type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";
import { Badge } from "./badge";
import { Label } from "./label";
import { Switch } from "./switch";

export function FeatureSwitch({
  active,
  checked,
  label,
  labelPosition,
  className,
  ...props
}: ComponentProps<typeof Switch> & {
  active: boolean;
  checked: boolean;
  label?: string;
  labelPosition?: "left";
}) {
  const id = useId();
  const t = useTranslations("Business");
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>
      <Switch id={id} checked={checked} {...props} />
      {label && (
        <Label
          htmlFor={id}
          className={labelPosition === "left" ? "order-first" : undefined}
        >
          {label}
        </Label>
      )}
      <Badge role="status">
        {t("featureState", {
          state: checked !== active ? "pending" : active ? "active" : "off",
        })}
      </Badge>
    </div>
  );
}
export function FormActions({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-2 border-t border-solid border-border pt-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
