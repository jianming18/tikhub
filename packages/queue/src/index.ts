import { setTimeout as delay } from "node:timers/promises";
import { type RedisConfig, redisClient } from "@tikhub/redis";
import {
  type Delivery,
  deliverySchema,
  type JobType,
  jobTypeSchema,
} from "@tikhub/shared";
import { Queue, Worker } from "bullmq";

const type = jobTypeSchema.enum;
const names = {
  [type.publish_video]: "publish",
  [type.poll_publish_status]: "publish-poll",
  [type.set_youtube_cover]: "publish-cover",
  [type.sync_account]: "account-sync",
  [type.inspect_media]: "media-probe",
  [type.r2_usage_sync]: "r2-usage-sync",
  [type.revoke_youtube]: "youtube-revocation",
  [type.cleanup_object]: "storage-cleanup",
  [type.send_notification]: "notification",
} satisfies Record<JobType, string>;

export function createQueues(config: RedisConfig, onError: () => void) {
  const prefix = queuePrefix(config.REDIS_KEY_PREFIX);
  const connection = redisClient(config, "producer");
  const consumer = redisClient(config, "consumer");
  const queues = new Map<string, Queue>();
  let closing = false;
  const workers = new Map<string, Worker>();
  function queue(name: string) {
    let instance = queues.get(name);
    if (!instance) {
      instance = new Queue(name, {
        prefix,
        connection,
        defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
      });
      instance.on("error", onError);
      queues.set(name, instance);
    }
    return instance;
  }
  function listen(
    name: string,
    concurrency: number,
    process: (data: unknown) => Promise<void>,
  ) {
    const current = workers.get(name);
    if (current) {
      current.concurrency = concurrency;
      return;
    }
    const worker = new Worker(name, (job) => process(job.data), {
      prefix,
      connection: consumer,
      autorun: false,
      concurrency,
    });
    worker.on("error", onError);
    worker.on("failed", onError);
    workers.set(name, worker);
    void worker
      .waitUntilReady()
      .then(() => {
        if (!closing) return worker.run();
      })
      .catch(onError);
  }
  return {
    async send(kind: JobType, message: Delivery, delay: number) {
      // A late outbox batch must keep its delivery pending for the next worker.
      if (closing) throw new Error("Queue is closing");
      const data = deliverySchema.parse(message);
      await queue(names[kind]).add(kind, data, {
        jobId: data.deliveryId,
        delay: Math.max(0, delay),
      });
    },
    consume(
      kind: JobType,
      concurrency: number,
      process: (data: Delivery) => Promise<void>,
    ) {
      listen(names[kind], concurrency, (data) =>
        process(deliverySchema.parse(data)),
      );
    },
    async schedule(run: () => Promise<void>) {
      listen("maintenance", 1, run);
      await queue("maintenance").upsertJobScheduler(
        "periodic",
        { every: 15000 },
        {
          name: "maintain",
          opts: { removeOnComplete: true, removeOnFail: true },
        },
      );
    },
    async close(force = false) {
      closing = true;
      // BullMQ duplicates the blocking connection asynchronously. Closing it during
      // initialization can reject the startup promise. Bound the wait if Core is down.
      await Promise.race([
        Promise.allSettled(
          [...workers.values()].map((worker) => worker.waitUntilReady()),
        ),
        delay(config.REDIS_CONNECT_TIMEOUT_MS, undefined, { ref: false }),
      ]);
      await Promise.all(
        [...workers.values()].map((worker) => worker.close(force)),
      );
      await Promise.all([...queues.values()].map((q) => q.close()));
      connection.disconnect();
      consumer.disconnect();
    },
  };
}

function queuePrefix(prefix: string) {
  return `${prefix}:v1:queue`;
}
