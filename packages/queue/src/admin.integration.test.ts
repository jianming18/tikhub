import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { jobTypeSchema } from "@tikhub/shared";
import { parseRedisEnv } from "@tikhub/shared/server";
import { expect, it } from "vitest";
import { createQueues } from "./index.js";

it.runIf(process.env.TIKHUB_REDIS_TEST === "1")(
  "delivers messages across two workers",
  async () => {
    const prefix = randomUUID();
    const env = { ...parseRedisEnv(), REDIS_KEY_PREFIX: prefix };
    const errors: string[] = [];
    const workers = [0, 1].map(() =>
      createQueues(env, () => errors.push("worker")),
    );
    const seen: string[] = [];
    const type = jobTypeSchema.enum.sync_account;
    try {
      await workers[0].send(type, { id: "first", deliveryId: randomUUID() }, 0);
      await workers[1].send(
        type,
        { id: "second", deliveryId: randomUUID() },
        0,
      );
      for (const worker of workers)
        worker.consume(type, 1, async (message) => {
          seen.push(message.id);
        });
      await expect.poll(() => seen.length).toBe(2);
      expect(seen.sort()).toEqual(["first", "second"]);
      expect(errors).toEqual([]);
    } finally {
      await Promise.all(workers.map((worker) => worker.close()));
    }
  },
);

it.runIf(process.env.TIKHUB_REDIS_TEST === "1")(
  "closes consumers during startup without rejecting Redis initialization",
  async () => {
    const errors: string[] = [];
    const queues = createQueues(
      { ...parseRedisEnv(), REDIS_KEY_PREFIX: randomUUID() },
      () => errors.push("queue"),
    );
    for (const type of jobTypeSchema.options)
      queues.consume(type, 1, async () => {});
    await queues.close();
    await expect(
      queues.send(
        jobTypeSchema.enum.sync_account,
        { id: "late", deliveryId: randomUUID() },
        0,
      ),
    ).rejects.toThrow();
    await delay(50);
    expect(errors).toEqual([]);
  },
);
