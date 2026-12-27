import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { listWorkspaceFiles, workspaceRoot } from "./workspace-files.mjs";

const reviewLines = 600;
const generated = new Set(["pnpm-lock.yaml"]);
const decoder = new TextDecoder("utf-8", { fatal: true });

let oversized = 0;
for (const file of listWorkspaceFiles()) {
  if (generated.has(basename(file)) || file.includes("/drizzle/meta/"))
    continue;

  const content = await readFile(resolve(workspaceRoot, file)).catch(
    (error) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    },
  );
  if (!content?.length || content.includes(0)) continue;

  let text;
  try {
    text = decoder.decode(content);
  } catch {
    continue;
  }

  const lines = text.split("\n").length - Number(text.endsWith("\n"));
  if (lines <= reviewLines) continue;

  console.log(`${file}: ${lines} lines`);
  oversized += 1;
}

console.log(
  `${oversized} files exceed ${reviewLines} lines; review them by responsibility (see AGENTS.md).`,
);
