"use client";
import { IconEye, IconEyeOff, IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { Input } from "./input";
import { Label } from "./label";
import { RadioGroupItem, RadioGroupRoot } from "./radio-group";
import { Textarea } from "./textarea";
import { ChoiceField } from "./workspace-fields";

type Feedback = { description?: ReactNode; error?: ReactNode };
type Field = Feedback & {
  label?: ReactNode;
  className?: string;
  endSlot?: ReactNode;
  inputClassName?: string;
  endClassName?: string;
};
function Message({ error, description, id }: { id?: string } & Feedback) {
  return error || description ? (
    <div
      id={id}
      role={error ? "alert" : undefined}
      className={cn(
        "text-xs wrap-anywhere",
        error ? "font-semibold" : "text-muted-foreground",
      )}
    >
      {error || description}
    </div>
  ) : null;
}
function FieldShell({
  label,
  description,
  error,
  className,
  endSlot,
  inputClassName,
  endClassName,
  children,
}: Field & {
  children: (attrs: {
    id: string;
    "aria-invalid": boolean;
    "aria-describedby"?: string;
    className?: string;
  }) => ReactNode;
}) {
  const id = useId();
  return (
    <div
      data-error={!!error || undefined}
      data-editor-field=""
      className={cn("grid min-w-0 gap-1", className)}
    >
      {label && <Label htmlFor={id}>{label}</Label>}
      <div className="relative min-w-0">
        {children({
          id,
          "aria-invalid": !!error,
          "aria-describedby": error || description ? `${id}-info` : undefined,
          className: cn(inputClassName, endSlot && "pr-10"),
        })}
        {endSlot && (
          <div
            className={cn(
              "absolute inset-y-0 right-2 flex items-center",
              endClassName,
            )}
          >
            {endSlot}
          </div>
        )}
      </div>
      <Message id={`${id}-info`} error={error} description={description} />
    </div>
  );
}
type InputProps = ComponentProps<"input"> & Field;
export function InputField({
  label,
  error,
  description,
  className,
  endSlot,
  inputClassName,
  endClassName,
  ...props
}: InputProps) {
  return (
    <FieldShell
      {...{
        label,
        error,
        description,
        className,
        endSlot,
        inputClassName,
        endClassName,
      }}
    >
      {(attrs) => <Input {...attrs} {...props} />}
    </FieldShell>
  );
}
export function AreaField({
  label,
  error,
  description,
  className,
  endSlot,
  inputClassName,
  endClassName,
  ...props
}: ComponentProps<"textarea"> & Field) {
  return (
    <FieldShell
      {...{
        label,
        error,
        description,
        className,
        endSlot,
        inputClassName,
        endClassName,
      }}
    >
      {(attrs) => <Textarea {...attrs} {...props} />}
    </FieldShell>
  );
}
export function PasswordField({
  toggleLabel,
  ...props
}: InputProps & { toggleLabel: string }) {
  const [show, set] = useState(false);
  const Icon = show ? IconEyeOff : IconEye;
  return (
    <InputField
      {...props}
      type={show ? "text" : "password"}
      endSlot={
        <Button
          size="icon"
          variant="ghost"
          disabled={props.disabled}
          aria-pressed={show}
          aria-label={toggleLabel}
          onClick={() => set(!show)}
        >
          <Icon size={16} />
        </Button>
      }
    />
  );
}

type Choice = ComponentProps<typeof ChoiceField> & Feedback;
export function SelectField({
  error,
  description,
  id: idProp,
  ...props
}: Choice) {
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const infoId = error || description ? `${id}-info` : undefined;
  return (
    <div
      data-editor-field=""
      className="min-w-0 max-w-full"
      data-error={!!error || undefined}
      style={props.style}
    >
      <ChoiceField
        {...props}
        id={id}
        aria-invalid={!!error}
        aria-describedby={infoId}
        style={undefined}
      />
      <Message id={infoId} error={error} description={description} />
    </div>
  );
}

export function parseTagList(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of text.split(/[,，\n]+/)) {
    const tag = raw.trim().replace(/^#+/, "").trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}

export function TagField({
  label,
  value,
  onChange,
  onDuplicate,
  options,
  disabled,
  ...props
}: Feedback & {
  label: ReactNode;
  placeholder?: string;
  options?: readonly string[];
  disabled?: boolean;
  className?: string;
  endSlot?: ReactNode;
  inputClassName?: string;
  endClassName?: string;
  value: string[];
  onChange: (next: string[]) => void;
  onDuplicate?: () => void;
}) {
  const [draft, set] = useState("");
  const list = useId();
  const t = useTranslations("Business");
  function add(text: string) {
    const next = [...value];
    let duplicate = false;
    for (const tag of parseTagList(text)) {
      if (next.some((v) => v.toLowerCase() === tag.toLowerCase()))
        duplicate = true;
      else next.push(tag);
    }
    if (next.length !== value.length) onChange(next);
    if (duplicate) onDuplicate?.();
    set("");
  }
  return (
    <div className="grid min-w-0 gap-1">
      <InputField
        {...props}
        label={label}
        disabled={disabled}
        list={options ? list : undefined}
        value={draft}
        onBlur={() => add(draft)}
        onChange={(e) => set(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            add(draft);
          } else if (e.key === "Backspace" && !draft && value.length)
            onChange(value.slice(0, -1));
        }}
      />
      {options && (
        <datalist id={list}>
          {options.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
      )}
      {value.length > 0 && (
        <div className="mt-1.5 flex min-w-0 flex-wrap gap-1.5">
          {value.map((tag) => (
            <Button
              key={tag}
              size="sm"
              variant="outline"
              className="max-w-full"
              disabled={disabled}
              aria-label={`${t("clear")} ${tag}`}
              onClick={() => onChange(value.filter((v) => v !== tag))}
            >
              <span className="truncate">{tag}</span>
              <IconX size={12} />
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
type Selection = { value: string; onChange: (v: string) => void };
export function RadioGroup({
  label,
  children,
  value,
  onChange,
  ...props
}: Selection & {
  label?: ReactNode;
  children: ReactNode;
  "aria-label"?: string;
}) {
  const labelId = useId();
  return (
    <div className="min-w-0">
      {label && (
        <span id={labelId} className="mb-2 block text-sm font-medium">
          {label}
        </span>
      )}
      <RadioGroupRoot
        {...props}
        aria-labelledby={!props["aria-label"] && label ? labelId : undefined}
        value={value}
        onValueChange={onChange}
      >
        {children}
      </RadioGroupRoot>
    </div>
  );
}
export function RadioOption({
  value,
  label,
  indicator,
  onClick,
}: {
  value: string;
  label: ReactNode;
  indicator?: "dot" | "check";
  onClick?: () => void;
}) {
  const id = useId();
  return (
    <div className="inline-flex items-center gap-2 text-sm">
      <RadioGroupItem
        id={id}
        value={value}
        indicator={indicator}
        onClick={onClick}
      />
      <Label htmlFor={id} className="cursor-pointer font-normal">
        {label}
      </Label>
    </div>
  );
}
