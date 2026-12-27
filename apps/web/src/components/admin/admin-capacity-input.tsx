"use client";

import { useTranslations } from "next-intl";
import { NumericField } from "@/components/shadcn/admin-fields";
import { SelectField } from "@/components/shadcn/editor-fields";
import type { StorageUnit } from "@/lib/format-bytes";

const units = ["MB", "GB"] as const;
export type CapacityInput = { value: number | string; unit: StorageUnit };

export function AdminCapacityInput({
  label,
  value,
  onChange,
  description,
  error,
  required,
}: {
  label: string;
  value: CapacityInput;
  onChange: (value: CapacityInput) => void;
  description?: string;
  error?: string | false;
  required?: boolean;
}) {
  const t = useTranslations("Admin.Tiers");
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_5.5rem] items-start gap-2">
      <NumericField
        style={{ minWidth: 0 }}
        label={label}
        description={description}
        required={required}
        min={0}
        value={value.value}
        onChange={(amount) => onChange({ ...value, value: amount })}
        error={error}
      />
      <SelectField
        label={t("unit")}
        aria-label={t("capacityUnit", { limit: label })}
        value={value.unit}
        options={units.map((unit) => ({ value: unit, label: t(unit) }))}
        onChange={(selected) => {
          const unit = units.find((option) => option === selected);
          if (unit) onChange({ ...value, unit });
        }}
      />
    </div>
  );
}
