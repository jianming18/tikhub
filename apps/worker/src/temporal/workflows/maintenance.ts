import { proxyActivities } from "@temporalio/workflow";
import { maintenanceActivityOptions } from "../contracts.js";

type MaintenanceActivities = {
  maintainActivity: () => Promise<{ deletedLogs: number }>;
  sweepTourAssetsActivity: () => Promise<void>;
};

const { maintainActivity, sweepTourAssetsActivity } =
  proxyActivities<MaintenanceActivities>({
    taskQueue: maintenanceActivityOptions.taskQueue,
    startToCloseTimeout: maintenanceActivityOptions.startToCloseTimeout,
    heartbeatTimeout: maintenanceActivityOptions.heartbeatTimeout,
    retry: { maximumAttempts: 1 },
  });

export async function maintenanceWorkflow() {
  await maintainActivity();
  await sweepTourAssetsActivity();
}
