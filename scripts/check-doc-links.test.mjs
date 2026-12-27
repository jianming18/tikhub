import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { workspaceRoot } from "./workspace-files.mjs";

function fixture({ onTestFinished }) {
  const cwd = mkdtempSync(join(tmpdir(), "doc-check-"));
  onTestFinished(() => rmSync(cwd, { force: true, recursive: true }));
  // A pre-commit hook can export the parent repository's index.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const git = (...args) => execFileSync("git", args, { cwd, env });
  git("init", "-q");
  const write = (file, content) => writeFileSync(join(cwd, file), content);
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "docs/api"), { recursive: true });
  for (const name of ["check-doc-links.mjs", "workspace-files.mjs"]) {
    copyFileSync(
      join(workspaceRoot, "scripts", name),
      join(cwd, "scripts", name),
    );
  }
  symlinkSync(
    join(workspaceRoot, "node_modules"),
    join(cwd, "node_modules"),
    "junction",
  );
  write("package.json", JSON.stringify({ scripts: { test: "vitest run" } }));
  write(
    "README.md",
    "## 文档地图\n\n[API](docs/api/) · [接口](docs/api/test.md#聚合)",
  );
  write("docs/api/test.md", "# 聚合\n\n`pnpm run test`");
  const check = () =>
    spawnSync(process.execPath, ["scripts/check-doc-links.mjs"], {
      cwd,
      env,
      encoding: "utf8",
    });
  return { write, git, check, cwd };
}

test("checks indexed untracked documents and excludes deleted paths from the count", (context) => {
  const { write, git, check, cwd } = fixture(context);
  write("removed.md", "old");
  git("add", "removed.md");
  unlinkSync(join(cwd, "removed.md"));
  expect(check()).toMatchObject({
    status: 0,
    stdout: expect.stringContaining("2 Markdown files"),
  });
});

test("reports missing index entries, invalid categories, paths, scripts and anchors", (context) => {
  const { write, check } = fixture(context);
  write(
    "README.md",
    "[outside map](extra.md)\n\n## 文档地图\n\n[API](docs/api/) · [接口](docs/api/test.md#missing) · [错误](%zz)",
  );
  write("extra.md", "`docs/api/old.md`\n\n```sh\npnpm run missing\n```");
  const { status, stderr } = check();
  expect(status).toBe(1);
  for (const message of [
    "missing from README",
    "outside a documented category",
    "target does not exist",
    "extra.md:4 unknown root script",
    "heading or anchor",
    "invalid URL encoding",
  ])
    expect(stderr).toContain(message);
});

test("counts UTF-8 bytes and lines independently", (context) => {
  const { write, check } = fixture(context);
  write("docs/api/test.md", `# 聚合\n${"中".repeat(6667)}`);
  write("docs/api/long.md", "x\n".repeat(301));
  const { status, stderr } = check();
  expect(status).toBe(1);
  expect(stderr).toContain("split document (2 lines, 20010 bytes)");
  expect(stderr).toContain("split document (301 lines, 602 bytes)");
});
