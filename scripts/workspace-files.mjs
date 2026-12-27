import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const workspaceRoot = fileURLToPath(new URL("../", import.meta.url));

export function listWorkspaceFiles() {
  const output = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: workspaceRoot, encoding: "utf8" },
  );
  return [...new Set(output.split("\0").filter(Boolean))].sort();
}
