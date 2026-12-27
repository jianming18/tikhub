import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleWorkflowCode } from "@temporalio/worker";

const workflowsPath = fileURLToPath(
  new URL("../src/temporal/workflows/index.ts", import.meta.url),
);
const outputPath = fileURLToPath(
  new URL("../dist/workflows.bundle.js", import.meta.url),
);
const { code } = await bundleWorkflowCode({ workflowsPath });
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, code);
console.log(
  `Workflow bundle written to ${outputPath} (${Buffer.byteLength(code)} bytes)`,
);
