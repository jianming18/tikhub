import { fileURLToPath } from "node:url";
import { bundleWorkflowCode } from "@temporalio/worker";
import { expect, it } from "vitest";
import { jobWorkflowNames, maintenanceWorkflowName } from "./contracts.js";

it("bundles every Temporal workflow for production workers", async () => {
  const { code } = await bundleWorkflowCode({
    workflowsPath: fileURLToPath(
      new URL("./workflows/index.ts", import.meta.url),
    ),
  });
  expect(code.length).toBeGreaterThan(0);
  for (const name of [
    ...Object.values(jobWorkflowNames),
    maintenanceWorkflowName,
  ])
    expect(code).toContain(name);
}, 30_000);
