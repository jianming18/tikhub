import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const globalsPath = resolve(srcRoot, "app/globals.css");
const undefinedUtilities = [
  "text-destructive",
  "outline-ring",
  "border-input",
  "bg-background",
] as const;
const requiredTokens = [
  "canvas",
  "panel",
  "muted",
  "selected",
  "border",
  "hover",
  "focus",
  "foreground",
  "muted-foreground",
  "primary",
  "primary-foreground",
  "positive",
  "negative",
] as const;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (/\.(?:ts|tsx|css)$/.test(entry.name) && !entry.name.includes(".test."))
      return [path];
    return [];
  });
}

function themeColors(css: string) {
  return new Map(
    Array.from(
      css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g),
    ).map((match) => [match[1], match[2]]),
  );
}

describe("theme tokens", () => {
  it("does not use undefined theme utility classes", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(srcRoot)) {
      const content = readFileSync(file, "utf8");
      for (const token of undefinedUtilities) {
        if (new RegExp(`\\b${token}\\b`).test(content))
          offenders.push(`${relative(srcRoot, file)}: ${token}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("defines the semantic tokens used by the workspace", () => {
    const colors = themeColors(readFileSync(globalsPath, "utf8"));
    expect([...colors.keys()]).toEqual(
      expect.arrayContaining([...requiredTokens]),
    );
  });

  it("removes outline-offset utility overrides so the global 2px gap applies", () => {
    const offenders = sourceFiles(srcRoot)
      .filter((file) => file !== globalsPath)
      .filter((file) => readFileSync(file, "utf8").includes("outline-offset"))
      .map((file) => relative(srcRoot, file));
    expect(offenders).toEqual([]);
    const css = readFileSync(globalsPath, "utf8");
    expect(css).toMatch(
      /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--color-focus\);[^}]*outline-offset:\s*2px;/s,
    );
  });
});
