import {
  type Client,
  ScheduleAlreadyRunning,
  ScheduleNotFoundError,
  ScheduleOverlapPolicy,
} from "@temporalio/client";
import type { createLogger } from "@tikhub/shared/server";
import {
  maintenanceInterval,
  maintenanceScheduleId,
  maintenanceWorkflowName,
  workflowTaskQueue,
} from "./contracts.js";

export async function ensureMaintenanceSchedule(
  client: Client,
  logger: ReturnType<typeof createLogger>,
) {
  const handle = client.schedule.getHandle(maintenanceScheduleId);
  try {
    await handle.describe();
    return false;
  } catch (error) {
    if (!(error instanceof ScheduleNotFoundError)) throw error;
  }
  try {
    await client.schedule.create({
      scheduleId: maintenanceScheduleId,
      spec: { intervals: [{ every: maintenanceInterval }] },
      action: {
        type: "startWorkflow",
        workflowType: maintenanceWorkflowName,
        taskQueue: workflowTaskQueue,
      },
      policies: { overlap: ScheduleOverlapPolicy.SKIP },
    });
    logger.info(
      { scheduleId: maintenanceScheduleId },
      "Maintenance schedule created",
    );
    return true;
  } catch (error) {
    if (error instanceof ScheduleAlreadyRunning) return false;
    throw error;
  }
}
