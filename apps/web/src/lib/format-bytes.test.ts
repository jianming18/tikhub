import { expect, it } from "vitest";
import {
  bytesToUnitValue,
  formatStorageLimit,
  nodeCapacityBytes,
  nodeCapacityInput,
  unitValueToBytes,
} from "./format-bytes";

const MB = 1024 ** 2;
const GB = 1024 ** 3;

it("uses MB below one GB and GB for clean values at or above the boundary", () => {
  expect(bytesToUnitValue(0)).toEqual({ value: 0, unit: "MB" });
  expect(bytesToUnitValue(MB)).toEqual({ value: 1, unit: "MB" });
  expect(bytesToUnitValue(1.5 * MB)).toEqual({ value: 1.5, unit: "MB" });
  expect(bytesToUnitValue(GB - 1)).toEqual({
    value: 1023.999999,
    unit: "MB",
  });
  expect(bytesToUnitValue(GB)).toEqual({ value: 1, unit: "GB" });
  expect(bytesToUnitValue(1.25 * GB)).toEqual({ value: 1.25, unit: "GB" });
});

it.each([1, MB + 1, GB - 1, GB + 1, 1500 * MB, Number.MAX_SAFE_INTEGER])(
  "preserves %s bytes through edit and save",
  (bytes) => {
    const { value, unit } = bytesToUnitValue(bytes);
    expect(unit).toBe("MB");
    expect(unitValueToBytes(value, unit)).toBe(bytes);
  },
);

it("rounds fractional capacity input to whole bytes", () => {
  expect(unitValueToBytes(1.5, "MB")).toBe(1572864);
  expect(unitValueToBytes(0.1, "GB")).toBe(107374182);
  expect(unitValueToBytes(0.5 / MB, "MB")).toBe(1);
  expect(unitValueToBytes(0.3, "MB")).toBe(314573);
  expect(unitValueToBytes(0.1 + 0.2, "MB")).toBe(314573);
});

it("formats compact capacity labels without floating-point tails", () => {
  expect(formatStorageLimit(5 * GB)).toBe("5 GB");
  expect(formatStorageLimit(500 * MB, "zh")).toBe("500 MB");
  expect(formatStorageLimit(1.25 * GB)).toBe("1.25 GB");
  expect(formatStorageLimit(unitValueToBytes(0.3, "MB"))).toBe("0.3 MB");
  expect(formatStorageLimit(unitValueToBytes(1.1, "GB"))).toBe("1.1 GB");
  expect(formatStorageLimit(GB + 1)).toBe("1,024.000001 MB");
  expect(formatStorageLimit(1)).toBe("0.000001 MB");
});

it("saves blank or explicit zero as the default R2 safeguard", () => {
  for (const value of ["", 0, "0.00"])
    expect(nodeCapacityBytes(value, "GB")).toBe(0);
  expect(nodeCapacityBytes("1.5", "MB")).toBe(1500000);
  expect(nodeCapacityBytes("9", "GB")).toBe(9000000000);
  for (const size of [1, MB, GB, 5 * GB + 1, 8999999999, 9000000000]) {
    const { value, unit } = nodeCapacityInput(size);
    expect(nodeCapacityBytes(value, unit)).toBe(size);
  }
});

it("rejects invalid limits instead of removing the node cap", () => {
  for (const value of [-1, "-", 0.1 / MB, Number.MAX_SAFE_INTEGER])
    expect(nodeCapacityBytes(value, "MB")).toBeUndefined();
});
