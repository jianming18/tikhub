import { expect, it } from "vitest";
import {
  formatBytes,
  formatMetric,
  formatR2Bytes,
  usagePercent,
} from "./overview-format";
import { extractResetToken } from "./reset-token";

it("formats missing metrics, real zeros and quota limits distinctly", () => {
  expect(formatMetric(null, "en")).toBe("—");
  expect(formatMetric(0, "en")).toBe("0");
  expect(formatMetric(999, "zh", true)).toBe("999");
  expect(formatMetric(9876, "zh", true)).toBe("9.9K");
  expect(formatMetric(12345, "zh", true)).toBe("12.3K");
  expect(formatMetric(1234567, "zh", true)).toBe("1.2M");
  expect(formatMetric(12345, "zh", true, "exceptZero")).toBe("+12.3K");
  expect(formatMetric(-12345, "zh", true, "exceptZero")).toBe("-12.3K");
  expect(formatBytes(5 * 1024 ** 3, "en")).toBe("5 GB");
  expect(formatR2Bytes(0, "zh-CN")).toBe("0 B");
  expect(formatR2Bytes(1, "zh-CN")).toBe("1 B");
  expect(formatR2Bytes(9000000000, "en")).toBe("9 GB");
  expect(formatR2Bytes(9000000000, "zh-CN")).toContain("9");
  expect(formatR2Bytes(1200000, "en")).toBe("1.2 MB");
  expect(formatR2Bytes(8659999999, "en", true)).toBe("8.65 GB");
  expect(usagePercent(8, 10)).toBe(80);
  expect(usagePercent(12, 10)).toBe(100);
  expect(usagePercent(0, 0)).toBe(0);
});

it("keeps compact metrics on the English K/M scale", () => {
  expect(formatMetric(9_999, "zh", true)).toBe("10K");
  expect(formatMetric(12_345, "zh", true)).toBe("12.3K");
  expect(formatMetric(1_234_567, "zh", true)).toBe("1.2M");
  expect(formatMetric(1_000_000_000, "zh", true)).toBe("1B");
});

it("removes all token parameters while retaining unrelated URL state", () => {
  expect(
    extractResetToken(
      "http://localhost:3000/forgot-password?token=sample%2Btest&mode=dev&token=second#check",
    ),
  ).toEqual({
    token: "sample+test",
    cleanAddress: "/forgot-password?mode=dev#check",
  });
  expect(extractResetToken("http://localhost:3000/forgot-password")).toEqual({
    token: null,
    cleanAddress: "/forgot-password",
  });
});
