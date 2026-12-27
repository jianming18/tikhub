import { WorkflowExecutionAlreadyStartedError } from "@temporalio/client";
import { createDb, type Db } from "@tikhub/db";
import type { createLogger } from "@tikhub/shared/server";
import { describe, expect, it, vi } from "vitest";
import {
  dueDispatchQuery,
  isAlreadyStartedError,
  startDispatchedWorkflow,
  workflowStartOptions,
} from "./dispatcher.js";

const deliveryId = "11111111-1111-4111-8111-111111111111";
const row = { id: "job-1", type: "sync_account" as const, deliveryId };

describe("Temporal dispatcher", () => {
  it("selects only due queued rows with SKIP LOCKED", async () => {
    const db = createDb("postgresql://localhost:1/tikhub_unused");
    try {
      const query = dueDispatchQuery(db).toSQL();
      expect(query.sql).toContain('"task_outbox"."status" = $1');
      expect(query.sql).toContain('"task_outbox"."dispatch_after"<=now()');
      expect(query.sql).toContain('"task_outbox"."run_at"<=now()');
      expect(query.sql).toContain(
        'order by "task_outbox"."dispatch_after", "task_outbox"."id"',
      );
      expect(query.sql).toContain("limit $2");
      expect(query.sql).toContain("for update skip locked");
      expect(query.params).toEqual(["queued", 100]);
    } finally {
      await db.$client.end();
    }
  });

  it("recognizes AlreadyStarted errors from the client and serialized errors", () => {
    expect(
      isAlreadyStartedError(
        new WorkflowExecutionAlreadyStartedError(
          "already started",
          "job:job-1:delivery",
          "syncAccountWorkflow",
        ),
      ),
    ).toBe(true);
    const named = new Error("already started");
    named.name = "WorkflowExecutionAlreadyStartedError";
    expect(isAlreadyStartedError(named)).toBe(true);
    expect(isAlreadyStartedError(new Error("other"))).toBe(false);
    expect(isAlreadyStartedError(null)).toBe(false);
  });

  it("starts workflows with delivery-scoped ids and idempotent policies", () => {
    expect(workflowStartOptions(row)).toEqual({
      taskQueue: "tikhub-main",
      workflowId: `job:job-1:${deliveryId}`,
      args: [{ jobId: "job-1", deliveryId, type: "sync_account" }],
      workflowIdConflictPolicy: "USE_EXISTING",
      workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
    });
  });

  it("logs and backs off when a completed workflow already owns the id", async () => {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const client = {
      workflow: {
        start: vi.fn(async () => {
          throw new WorkflowExecutionAlreadyStartedError(
            "already started",
            `job:job-1:${deliveryId}`,
            "syncAccountWorkflow",
          );
        }),
      },
    };
    const result = await startDispatchedWorkflow(
      {} as Db,
      client as never,
      logger as unknown as ReturnType<typeof createLogger>,
      "owner",
      row,
    );
    expect(result).toBe("already_started");
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("logs and backs off when workflow start fails", async () => {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const client = {
      workflow: {
        start: vi.fn(async () => {
          throw new Error("Temporal unavailable");
        }),
      },
    };
    const result = await startDispatchedWorkflow(
      {} as Db,
      client as never,
      logger as unknown as ReturnType<typeof createLogger>,
      "owner",
      row,
    );
    expect(result).toBe("failed");
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
