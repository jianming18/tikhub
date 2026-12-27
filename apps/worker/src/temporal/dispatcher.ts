import { randomUUID } from "node:crypto";
import {
  type Client,
  WorkflowExecutionAlreadyStartedError,
} from "@temporalio/client";
import {
  WorkflowIdConflictPolicy,
  WorkflowIdReusePolicy,
} from "@temporalio/common";
import { type Db, jobState, jobs, type Transaction } from "@tikhub/db";
import type { JobType } from "@tikhub/shared";
import type { createLogger } from "@tikhub/shared/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  type JobWorkflowInput,
  jobWorkflowNames,
  workflowIdFor,
  workflowTaskQueue,
} from "./contracts.js";

type DispatchRow = {
  id: string;
  type: JobType;
  deliveryId: string;
};

export function dueDispatchQuery(tx: Pick<Db, "select">) {
  return tx
    .select({ id: jobs.id, type: jobs.type, deliveryId: jobs.deliveryId })
    .from(jobs)
    .where(
      and(
        eq(jobs.status, jobState.queued),
        sql`${jobs.dispatchAfter}<=now()`,
        sql`${jobs.runAt}<=now()`,
      ),
    )
    .orderBy(jobs.dispatchAfter, jobs.id)
    .limit(100)
    .for("update", { skipLocked: true });
}

export function isAlreadyStartedError(error: unknown) {
  return (
    error instanceof WorkflowExecutionAlreadyStartedError ||
    (error instanceof Error &&
      error.name === "WorkflowExecutionAlreadyStartedError")
  );
}

export function workflowStartOptions(row: DispatchRow) {
  const input: JobWorkflowInput = {
    jobId: row.id,
    deliveryId: row.deliveryId,
    type: row.type,
  };
  return {
    taskQueue: workflowTaskQueue,
    workflowId: workflowIdFor(row.id, row.deliveryId),
    args: [input],
    workflowIdConflictPolicy: WorkflowIdConflictPolicy.USE_EXISTING,
    workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE_FAILED_ONLY,
  };
}

export async function startDispatchedWorkflow(
  db: Db,
  client: Pick<Client, "workflow">,
  logger: ReturnType<typeof createLogger>,
  owner: string,
  row: DispatchRow,
): Promise<"started" | "already_started" | "failed"> {
  const options = workflowStartOptions(row);
  try {
    await client.workflow.start(jobWorkflowNames[row.type], options);
  } catch (error) {
    if (isAlreadyStartedError(error)) {
      logger.error(
        {
          jobId: row.id,
          deliveryId: row.deliveryId,
          workflowId: options.workflowId,
          type: row.type,
        },
        "Temporal workflow already completed while job is still queued",
      );
      return "already_started";
    }
    logger.warn(
      {
        err: error,
        jobId: row.id,
        deliveryId: row.deliveryId,
        workflowId: options.workflowId,
        type: row.type,
      },
      "Temporal workflow start failed",
    );
    return "failed";
  }
  await db
    .update(jobs)
    .set({
      dispatchOwner: null,
      dispatchedAt: sql`coalesce(${jobs.dispatchedAt},now())`,
      dispatchAfter: sql`greatest(${jobs.runAt},now())+interval '60 seconds'`,
    })
    .where(
      and(
        eq(jobs.id, row.id),
        eq(jobs.deliveryId, row.deliveryId),
        eq(jobs.dispatchOwner, owner),
        eq(jobs.status, jobState.queued),
      ),
    );
  return "started";
}

export async function dispatchTemporal(
  db: Db,
  client: Pick<Client, "workflow">,
  logger: ReturnType<typeof createLogger>,
) {
  const owner = randomUUID();
  const batch = await db.transaction(async (tx: Transaction) => {
    const rows = await dueDispatchQuery(tx);
    if (!rows.length) return [];
    return tx
      .update(jobs)
      .set({
        dispatchOwner: owner,
        dispatchAfter: sql`now()+interval '30 seconds'`,
        dispatchAttempts: sql`${jobs.dispatchAttempts}+1`,
      })
      .where(
        inArray(
          jobs.id,
          rows.map((row) => row.id),
        ),
      )
      .returning({
        id: jobs.id,
        type: jobs.type,
        deliveryId: jobs.deliveryId,
      });
  });
  const results = await Promise.all(
    batch.map((row) => startDispatchedWorkflow(db, client, logger, owner, row)),
  );
  return {
    selected: batch.length,
    started: results.filter((result) => result === "started").length,
    alreadyStarted: results.filter((result) => result === "already_started")
      .length,
    failed: results.filter((result) => result === "failed").length,
  };
}
