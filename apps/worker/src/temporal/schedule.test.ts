import {
  type Client,
  ScheduleAlreadyRunning,
  ScheduleNotFoundError,
  ScheduleOverlapPolicy,
} from "@temporalio/client";
import type { createLogger } from "@tikhub/shared/server";
import { describe, expect, it, vi } from "vitest";
import { ensureMaintenanceSchedule } from "./schedule.js";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe("maintenance schedule", () => {
  it("preserves an existing schedule and its paused state", async () => {
    const create = vi.fn();
    const describe = vi.fn(async () => ({}));
    const client = {
      schedule: {
        getHandle: vi.fn(() => ({ describe })),
        create,
      },
    };
    expect(
      await ensureMaintenanceSchedule(
        client as unknown as Client,
        logger as unknown as ReturnType<typeof createLogger>,
      ),
    ).toBe(false);
    expect(describe).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });

  it("creates the 15s SKIP schedule when missing", async () => {
    const create = vi.fn(async () => ({}));
    const client = {
      schedule: {
        getHandle: vi.fn(() => ({
          describe: vi.fn(async () => {
            throw new ScheduleNotFoundError("missing", "tikhub-maintenance");
          }),
        })),
        create,
      },
    };
    expect(
      await ensureMaintenanceSchedule(
        client as unknown as Client,
        logger as unknown as ReturnType<typeof createLogger>,
      ),
    ).toBe(true);
    expect(create).toHaveBeenCalledWith({
      scheduleId: "tikhub-maintenance",
      spec: { intervals: [{ every: "15s" }] },
      action: {
        type: "startWorkflow",
        workflowType: "maintenanceWorkflow",
        taskQueue: "tikhub-main",
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP },
    });
  });

  it("treats a concurrent create as existing and surfaces other errors", async () => {
    const already = {
      schedule: {
        getHandle: vi.fn(() => ({
          describe: vi.fn(async () => {
            throw new ScheduleNotFoundError("missing", "tikhub-maintenance");
          }),
        })),
        create: vi.fn(async () => {
          throw new ScheduleAlreadyRunning("exists", "tikhub-maintenance");
        }),
      },
    };
    expect(
      await ensureMaintenanceSchedule(
        already as unknown as Client,
        logger as unknown as ReturnType<typeof createLogger>,
      ),
    ).toBe(false);
    const broken = {
      schedule: {
        getHandle: vi.fn(() => ({
          describe: vi.fn(async () => {
            throw new Error("unavailable");
          }),
        })),
        create: vi.fn(),
      },
    };
    await expect(
      ensureMaintenanceSchedule(
        broken as unknown as Client,
        logger as unknown as ReturnType<typeof createLogger>,
      ),
    ).rejects.toThrow("unavailable");
  });
});
