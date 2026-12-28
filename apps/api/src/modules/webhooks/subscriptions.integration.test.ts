import { randomUUID } from "node:crypto";
import { createDb, quotaTiers, users } from "@tikhub/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, it } from "vitest";
import { subscriptionCases } from "./subscription-cases.js";

const databaseUrl = process.env.TIKHUB_GOVERNANCE_TEST_DATABASE_URL;

describe.runIf(Boolean(databaseUrl))(
  "YouTube subscriptions with PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    const id = randomUUID();
    const other = `other-${id}`;

    beforeAll(async () => {
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      if (!tier) throw new Error("Missing default quota tier");
      await db.insert(users).values({
        id: other,
        name: other,
        email: `${other}@example.test`,
        tierId: tier.id,
      });
    });

    afterAll(async () => {
      await db.delete(users).where(eq(users.id, other));
      await db.$client.end();
    });

    it("renews YouTube subscriptions and verifies notifications before queueing account sync", async () => {
      await subscriptionCases(db, other);
    });
  },
);
