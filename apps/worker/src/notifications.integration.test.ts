import { randomUUID } from "node:crypto";
import {
  createDb,
  userNotificationDeliveries as deliveries,
  jobState,
  jobs,
  jobType,
  quotaTiers,
  users,
} from "@tikhub/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { suppressLegacyNotification } from "./notification-state.js";
import { claim } from "./queue.js";

const databaseUrl = process.env.TIKHUB_NOTIFICATION_TEST_DATABASE_URL;
describe.runIf(Boolean(databaseUrl))("retired subscription mail", () => {
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  const owner = randomUUID();
  const tier = randomUUID();
  beforeAll(async () => {
    await db.insert(quotaTiers).values({
      id: tier,
      name: tier,
      maxAccounts: 3,
      maxDailyPublishes: 3,
      maxStorageBytes: 100n,
      maxFileSizeBytes: 100n,
    });
    await db.insert(users).values({
      id: owner,
      email: `${owner}@example.test`,
      emailVerified: true,
      name: "Recipient",
      tierId: tier,
    });
  });
  afterAll(async () => {
    if (!databaseUrl) return;
    await db.delete(jobs).where(sql`${jobs.payload}->>'userId' = ${owner}`);
    await db.delete(users).where(eq(users.id, owner));
    await db.delete(quotaTiers).where(eq(quotaTiers.id, tier));
    await db.$client.end();
  });
  it.each([
    ["pending", "suppressed", jobState.cancelled],
    ["sending", "unknown", jobState.failed],
  ] as const)(
    "drains %s jobs without sending",
    async (status, result, state) => {
      const id = randomUUID();
      const now = new Date();
      await db.insert(deliveries).values({
        id,
        userId: owner,
        mergeKey: id,
        windowStart: now,
        sendAfter: now,
        status,
      });
      const [delivery] = await db
        .insert(jobs)
        .values({
          id,
          type: jobType.send_notification,
          payload: { userId: owner, deliveryId: id },
        })
        .returning({ id: jobs.id, deliveryId: jobs.deliveryId });
      const [task] = await claim(
        db,
        owner,
        [jobType.send_notification],
        1,
        delivery,
      );
      expect(task.id).toBe(id);
      await suppressLegacyNotification(db, task);
      const [row] = await db
        .select()
        .from(deliveries)
        .where(eq(deliveries.id, id));
      expect(row).toMatchObject({ status: result, sentAt: null, attempts: 0 });
      const [job] = await db.select().from(jobs).where(eq(jobs.id, id));
      expect(job.status).toBe(state);
    },
  );
});
