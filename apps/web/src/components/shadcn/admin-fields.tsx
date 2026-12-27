"use client";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useState,
} from "react";
import { InputField } from "./editor-fields";

type Props = Omit<
  ComponentProps<typeof InputField>,
  "value" | "onChange" | "type"
>;
export function NumericField({
  value,
  suffix,
  onChange,
  style,
  inputClassName,
  endClassName,
  ...props
}: Props & {
  value: number | string;
  suffix?: string;
  onChange: (v: number | string) => void;
}) {
  return (
    <div data-admin-number="" className="min-w-0" style={style}>
      <InputField
        {...props}
        type="number"
        value={value}
        inputClassName={[
          "tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
          suffix ? (suffix.trim().length > 1 ? "pr-12" : "pr-10") : "",
          inputClassName ?? "",
        ]
          .filter(Boolean)
          .join(" ")}
        endClassName={endClassName ?? "right-3"}
        endSlot={
          suffix ? (
            <span className="pointer-events-none text-xs text-muted-foreground">
              {suffix.trim()}
            </span>
          ) : undefined
        }
        onChange={(e) =>
          onChange(
            e.currentTarget.value === "" ? "" : e.currentTarget.valueAsNumber,
          )
        }
      />
    </div>
  );
}
export function CopyButton({
  value,
  children,
}: {
  value: string;
  children: (state: { copied: boolean; copy: () => void }) => ReactNode;
}) {
  const [copied, set] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => set(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return children({
    copied,
    copy: () =>
      void navigator.clipboard?.writeText(value).then(
        () => set(true),
        () => set(false),
      ),
  });
}
