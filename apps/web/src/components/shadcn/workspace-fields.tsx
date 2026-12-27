"use client";
import { IconCheck, IconChevronDown, IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useId,
  useRef,
  useState,
} from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./dialog";
import { Input } from "./input";
import { Label } from "./label";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";
import { Switch } from "./switch";
import { Textarea } from "./textarea";

export function FieldClearButton({
  label,
  onClear,
  focusRef,
}: {
  label: string;
  onClear: () => void;
  focusRef?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClear();
        focusRef?.current?.focus();
      }}
      className="absolute inset-y-0 right-1 my-auto inline-flex size-7 cursor-pointer items-center justify-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
    >
      <IconX size={14} />
    </button>
  );
}

export function TextField({
  label,
  startIcon,
  className,
  ...props
}: ComponentProps<"input"> & { label?: string; startIcon?: ReactNode }) {
  const id = useId();
  return (
    <div className={cn("min-w-0", className)}>
      {label && <Label htmlFor={id}>{label}</Label>}
      <div className="relative">
        {startIcon && (
          <span className="pointer-events-none absolute top-1/2 left-3 flex -translate-y-1/2 text-muted-foreground">
            {startIcon}
          </span>
        )}
        <Input id={id} className={startIcon ? "pl-9" : undefined} {...props} />
      </div>
    </div>
  );
}
export function NotesField({
  label,
  ...props
}: ComponentProps<"textarea"> & { label: string }) {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} {...props} />
    </div>
  );
}
export function CheckField({
  description,
  label,
  checked,
  indeterminate,
  onCheckedChange,
  className,
  ...props
}: Omit<ComponentProps<typeof Checkbox>, "checked" | "onCheckedChange"> & {
  label?: ReactNode;
  description?: ReactNode;
  checked?: boolean;
  indeterminate?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}) {
  const id = useId();
  const control = (
    <Checkbox
      id={id}
      checked={indeterminate ? "indeterminate" : checked}
      onCheckedChange={(next) => onCheckedChange?.(next === true)}
      aria-describedby={description ? `${id}-description` : undefined}
      className={cn(label && "mt-0.5", className)}
      {...props}
    />
  );
  return label ? (
    <div className="flex items-start gap-2">
      {control}
      <div className="min-w-0">
        <Label htmlFor={id} className="block cursor-pointer leading-5">
          {label}
        </Label>
        {description && (
          <div
            id={`${id}-description`}
            className="text-xs text-muted-foreground"
          >
            {description}
          </div>
        )}
      </div>
    </div>
  ) : (
    control
  );
}
export function ToggleField({
  label,
  ...props
}: ComponentProps<typeof Switch> & { label: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} {...props} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

const choiceWidths = {
  compact: "w-40",
  default: "w-52",
  wide: "w-72",
} as const;

type Option = { value: string; label: string; disabled?: boolean };
type ChoiceProps = {
  id?: string;
  label?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  options: readonly (Option | string | { group: string; items: Option[] })[];
  value?: string | null;
  onChange: (value: string | null) => void;
  searchable?: boolean;
  disabled?: boolean;
  clearable?: boolean;
  clearLabel?: string;
  title?: string;
  placeholder?: string;
  width?: keyof typeof choiceWidths;
  className?: string;
  style?: React.CSSProperties;
  renderOption?: (args: { option: Option }) => ReactNode;
};

function SearchPicker({
  multiple = false,
  id,
  options,
  selected,
  name,
  ariaInvalid,
  ariaDescribedBy,
  children,
  choose,
  renderOption,
  disabled,
  hideChevron,
  triggerRef,
  open,
  onOpenChange,
}: {
  options: (Option & { group?: string })[];
  multiple?: boolean;
  id?: string;
  selected: string[];
  name: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  children: ReactNode;
  choose: (v: string) => void;
  renderOption?: ChoiceProps["renderOption"];
  disabled?: boolean;
  hideChevron?: boolean;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations("Business");
  const [localOpen, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const isOpen = open ?? localOpen;
  function change(next: boolean) {
    setOpen(next);
    if (!next) setQuery("");
    onOpenChange?.(next);
  }
  function selectOption(value: string) {
    choose(value);
    if (!multiple) change(false);
  }
  const grouped = options.reduce<
    { group?: string; items: (Option & { group?: string })[] }[]
  >((acc, option) => {
    const prev = acc.at(-1);
    if (prev && prev.group === option.group) prev.items.push(option);
    else acc.push({ group: option.group, items: [option] });
    return acc;
  }, []);
  const command = (
    <Command className="rounded-control">
      <CommandInput
        aria-label={name}
        value={query}
        onValueChange={setQuery}
        className="h-9"
      />
      <CommandList className="max-h-[min(18rem,50vh)]">
        <CommandEmpty className="flex flex-col items-center gap-2 py-4">
          <span>{t("noResults")}</span>
          {query && (
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={() => setQuery("")}
            >
              {t("clearSearch")}
            </Button>
          )}
        </CommandEmpty>
        {grouped.map((section) => (
          <CommandGroup
            key={section.group ?? "__default"}
            heading={section.group}
          >
            {section.items.map((option) => {
              const isSelected = selected.includes(option.value);
              return (
                <CommandItem
                  key={option.value}
                  value={`${option.label} ${option.value}`}
                  disabled={option.disabled}
                  data-checked={isSelected ? "true" : undefined}
                  onSelect={() => selectOption(option.value)}
                  className={cn(
                    "justify-between whitespace-normal wrap-anywhere",
                    isSelected && "font-medium text-foreground",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    {renderOption?.({ option }) ?? option.label}
                  </span>
                  {multiple ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-sm border",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input bg-background",
                      )}
                    >
                      {isSelected && <IconCheck size={12} stroke={3} />}
                    </span>
                  ) : (
                    isSelected && (
                      <IconCheck
                        size={16}
                        className="shrink-0 text-primary"
                        aria-hidden="true"
                      />
                    )
                  )}
                  <span className="sr-only">
                    {isSelected
                      ? t("optionSelected")
                      : multiple
                        ? t("optionUnselected")
                        : ""}
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
  const trigger = (
    <Button
      ref={triggerRef}
      id={id}
      type="button"
      variant="outline"
      disabled={disabled}
      aria-label={name}
      aria-invalid={ariaInvalid}
      aria-describedby={ariaDescribedBy}
      className={cn(
        "w-full min-w-0 justify-between px-3",
        hideChevron && "pr-9",
      )}
    >
      {children}
      {!hideChevron && <IconChevronDown size={14} className="shrink-0" />}
    </Button>
  );
  if (!multiple) {
    return (
      <Popover open={isOpen} onOpenChange={change}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[var(--radix-popover-trigger-width)] min-w-[14rem] p-0"
        >
          {command}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <Dialog open={isOpen} onOpenChange={change}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        className="w-[28rem] p-4"
      >
        <DialogTitle className="mb-3 text-base">{name}</DialogTitle>
        {command}
      </DialogContent>
    </Dialog>
  );
}
export function ChoiceField({
  id: idProp,
  label,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
  options: rawOptions,
  value,
  onChange,
  searchable,
  disabled,
  clearable,
  clearLabel,
  placeholder,
  title,
  width,
  className,
  style,
  renderOption,
}: ChoiceProps) {
  const t = useTranslations("Business");
  const generatedId = useId();
  const id = idProp ?? generatedId;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const name = ariaLabel ?? label ?? placeholder ?? "";
  const options = rawOptions.flatMap<Option & { group?: string }>((item) =>
    typeof item === "string"
      ? [{ label: item, value: item }]
      : "items" in item
        ? item.items.map((option) => ({ ...option, group: item.group }))
        : [item],
  );
  const current = options.find((o) => o.value === value);
  const showClear = Boolean(clearable && value != null && !disabled);
  return (
    <div
      className={cn(
        "grid min-w-0 max-w-full gap-1",
        width && choiceWidths[width],
        className,
      )}
      title={title}
      style={style}
    >
      {label && <Label htmlFor={id}>{label}</Label>}
      <div className="relative min-w-0">
        {searchable ? (
          <SearchPicker
            id={id}
            name={name}
            ariaInvalid={ariaInvalid}
            ariaDescribedBy={ariaDescribedBy}
            options={options}
            selected={value == null ? [] : [value]}
            choose={onChange}
            disabled={disabled}
            hideChevron={showClear}
            triggerRef={triggerRef}
            renderOption={renderOption}
          >
            <span className="truncate">
              {current?.label ?? placeholder ?? "—"}
            </span>
          </SearchPicker>
        ) : (
          <Select
            value={value == null ? "" : `v:${value}`}
            onValueChange={(v) => onChange(v.slice(2))}
            disabled={disabled}
          >
            <SelectTrigger
              ref={triggerRef}
              id={id}
              aria-label={name}
              aria-invalid={ariaInvalid}
              aria-describedby={ariaDescribedBy}
              className={cn(
                "w-full min-w-0",
                showClear && "pr-9 [&>svg:last-child]:hidden",
              )}
            >
              <SelectValue placeholder={placeholder ?? "—"} />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem
                  key={o.value}
                  value={`v:${o.value}`}
                  disabled={o.disabled}
                >
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {showClear && (
          <FieldClearButton
            label={clearLabel ?? t("clear")}
            onClear={() => onChange(null)}
            focusRef={triggerRef}
          />
        )}
      </div>
    </div>
  );
}
