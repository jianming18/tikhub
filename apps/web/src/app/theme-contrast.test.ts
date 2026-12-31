import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const globalsPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "globals.css",
);

function themeColors() {
  const css = readFileSync(globalsPath, "utf8");
  return new Map(
    Array.from(
      css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g),
    ).map((match) => [match[1], match[2]]),
  );
}

function luminance(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);
  const channels = [value >> 16, (value >> 8) & 255, value & 255].map(
    (channel) => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    },
  );
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground: string, background: string) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const colors = themeColors();

function ratio(foreground: string, background: string) {
  const fg = colors.get(foreground);
  const bg = colors.get(background);
  expect(fg, `--color-${foreground}`).toBeDefined();
  expect(bg, `--color-${background}`).toBeDefined();
  return contrast(fg as string, bg as string);
}

const textPairs = [
  ["foreground", "canvas"],
  ["foreground", "panel"],
  ["foreground", "muted"],
  ["foreground", "selected"],
  ["muted-foreground", "canvas"],
  ["muted-foreground", "panel"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "selected"],
  ["primary-foreground", "primary"],
  ["primary", "canvas"],
  ["primary", "panel"],
  ["primary", "selected"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["positive", "canvas"],
  ["positive", "panel"],
  ["positive", "positive-muted"],
  ["negative", "canvas"],
  ["negative", "panel"],
  ["negative", "negative-muted"],
] as const;

const boundaryPairs = [
  ["border", "canvas"],
  ["border", "panel"],
  ["hover", "canvas"],
  ["hover", "panel"],
  ["focus", "canvas"],
  ["focus", "panel"],
] as const;

describe("theme contrast", () => {
  it.each(textPairs)("%s on %s reaches 4.5:1", (foreground, background) => {
    expect(ratio(foreground, background)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(boundaryPairs)("%s on %s reaches 3:1", (foreground, background) => {
    expect(ratio(foreground, background)).toBeGreaterThanOrEqual(3);
  });
});
