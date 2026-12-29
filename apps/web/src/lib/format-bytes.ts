const bytesPerUnit = { MB: 1024 ** 2, GB: 1024 ** 3 };

export type StorageUnit = keyof typeof bytesPerUnit;

export function bytesToUnitValue(bytes: number): {
  value: number;
  unit: StorageUnit;
} {
  if (bytes >= bytesPerUnit.GB) {
    const value = Number((bytes / bytesPerUnit.GB).toFixed(3));
    if (unitValueToBytes(value, "GB") === bytes) return { value, unit: "GB" };
  }

  const megabytes = bytes / bytesPerUnit.MB;
  // Use the shortest decimal that saves back to the same byte count.
  for (let digits = 0; digits < 7; digits += 1) {
    const value = Number(megabytes.toFixed(digits));
    if (unitValueToBytes(value, "MB") === bytes) return { value, unit: "MB" };
  }
  return { value: Number(megabytes.toFixed(7)), unit: "MB" };
}

export function unitValueToBytes(value: number, unit: StorageUnit): number {
  return Math.round(value * bytesPerUnit[unit]);
}

export function formatStorageLimit(bytes: number, locale = "zh-CN"): string {
  const { value, unit } = bytesToUnitValue(bytes);
  const formatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 7,
  }).format(value);
  return `${formatted} ${unit}`;
}

// The node editor uses the same decimal units as the R2 meter. Preserve exact stored bytes when reopening.
const r2Units = { MB: 1000 ** 2, GB: 1000 ** 3 };
export function nodeCapacityInput(bytes: number) {
  const unit: StorageUnit = bytes >= r2Units.GB ? "GB" : "MB";
  return { unit, value: bytes / r2Units[unit] };
}

export function nodeCapacityBytes(value: number | string, unit: StorageUnit) {
  const amount = Number(value);
  if (value === "" || amount === 0) return 0;
  const bytes = Math.round(amount * r2Units[unit]);
  // 正数舍入到零会意外取消节点上限。
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined;
}
