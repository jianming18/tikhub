import { jobTypeSchema } from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import {
  jobActivityNames,
  jobActivityOptions,
  jobTypes,
  jobWorkflowNames,
  maintenanceActivityOptions,
  maintenanceInterval,
  maintenanceScheduleId,
  maintenanceWorkflowName,
  parseJobWorkflowInput,
  reconcileActivityOptions,
  taskQueues,
  workflowIdFor,
  workflowTaskQueue,
} from "./contracts.js";

const deliveryId = "11111111-1111-4111-8111-111111111111";

describe("Temporal job contracts", () => {
  it("covers every outbox job type with unique workflow and activity names", () => {
    expect([...jobTypes]).toEqual([...jobTypeSchema.options]);
    expect(Object.keys(jobWorkflowNames).sort()).toEqual(
      [...jobTypeSchema.options].sort(),
    );
    expect(Object.keys(jobActivityNames).sort()).toEqual(
      [...jobTypeSchema.options].sort(),
    );
    expect(Object.keys(jobActivityOptions).sort()).toEqual(
      [...jobTypeSchema.options].sort(),
    );
    expect(new Set(Object.values(jobWorkflowNames)).size).toBe(jobTypes.length);
    expect(new Set(Object.values(jobActivityNames)).size).toBe(jobTypes.length);
    for (const type of jobTypes) {
      expect(jobActivityOptions[type].taskQueue).toMatch(/^tikhub-/);
      expect(jobActivityOptions[type].startToCloseTimeout).toMatch(/\d+[smh]$/);
      expect(jobActivityOptions[type].heartbeatTimeout).toMatch(/\d+[smh]$/);
    }
  });

  it("keeps the designed task queues, timeouts, and maintenance schedule", () => {
    expect(workflowTaskQueue).toBe("tikhub-main");
    expect(taskQueues).toEqual({
      publish: "tikhub-publish",
      sync: "tikhub-sync",
      cleanup: "tikhub-cleanup",
      media: "tikhub-media",
      independent: "tikhub-independent",
      maintenance: "tikhub-maintenance",
    });
    expect(jobActivityOptions.publish_video).toEqual({
      taskQueue: "tikhub-publish",
      startToCloseTimeout: "2h",
      heartbeatTimeout: "3m",
    });
    expect(jobActivityOptions.poll_publish_status).toEqual({
      taskQueue: "tikhub-publish",
      startToCloseTimeout: "2m",
      heartbeatTimeout: "1m",
    });
    expect(jobActivityOptions.sync_account).toEqual({
      taskQueue: "tikhub-sync",
      startToCloseTimeout: "1h",
      heartbeatTimeout: "3m",
    });
    expect(jobActivityOptions.refresh_hourly_views).toEqual({
      taskQueue: "tikhub-sync",
      startToCloseTimeout: "30m",
      heartbeatTimeout: "3m",
    });
    expect(jobActivityOptions.inspect_media).toEqual({
      taskQueue: "tikhub-media",
      startToCloseTimeout: "10m",
      heartbeatTimeout: "3m",
    });
    expect(maintenanceActivityOptions).toEqual({
      taskQueue: "tikhub-maintenance",
      startToCloseTimeout: "2m",
      heartbeatTimeout: "1m",
    });
    expect(reconcileActivityOptions).toEqual({
      taskQueue: "tikhub-maintenance",
      startToCloseTimeout: "30s",
      retry: {
        maximumAttempts: 5,
        initialInterval: "1s",
        backoffCoefficient: 2,
        maximumInterval: "30s",
      },
    });
    expect(maintenanceScheduleId).toBe("tikhub-maintenance");
    expect(maintenanceWorkflowName).toBe("maintenanceWorkflow");
    expect(maintenanceInterval).toBe("15s");
  });

  it("builds the delivery-scoped workflow id", () => {
    expect(workflowIdFor("job-1", deliveryId)).toBe(`job:job-1:${deliveryId}`);
  });

  it("validates workflow input and rejects malformed or mismatched values", () => {
    expect(
      parseJobWorkflowInput(
        { jobId: "job-1", deliveryId, type: "publish_video", extra: true },
        "publish_video",
      ),
    ).toEqual({ jobId: "job-1", deliveryId, type: "publish_video" });
    expect(
      parseJobWorkflowInput({
        jobId: "job-1",
        deliveryId,
        type: "sync_account",
      }),
    ).toEqual({ jobId: "job-1", deliveryId, type: "sync_account" });
    for (const input of [
      null,
      "job",
      {},
      { jobId: "", deliveryId, type: "sync_account" },
      { jobId: "job-1", deliveryId: "not-a-uuid", type: "sync_account" },
      { jobId: "job-1", deliveryId, type: "unknown" },
      { jobId: "job-1", deliveryId, type: "sync_account" },
    ]) {
      expect(() =>
        parseJobWorkflowInput(
          input,
          input &&
            typeof input === "object" &&
            (input as { type?: string }).type === "sync_account"
            ? "publish_video"
            : undefined,
        ),
      ).toThrow();
    }
  });
});
