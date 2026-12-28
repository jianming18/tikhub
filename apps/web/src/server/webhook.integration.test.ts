import { randomUUID } from "node:crypto";
import {
  createDb,
  mediaFiles,
  quotaTiers,
  socialAccounts,
  storageNodes,
  systemSettings,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import { platformSchema } from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, it } from "vitest";
import { adminTestLockKey, lockTestDatabase } from "./test-db-lock";
import { webhookCases } from "./webhook-cases";

const databaseUrl = process.env.TIKHUB_ADMIN_TEST_DATABASE_URL;
const origin = process.env.TIKHUB_ADMIN_TEST_ORIGIN;
const master = process.env.ENCRYPTION_MASTER_KEY;

describe.runIf(Boolean(databaseUrl && origin && master))(
  "TikTok webhook callbacks with PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    const id = randomUUID();
    const user = `webhook-user-${id}`;
    const node = `webhook-node-${id}`;
    const file = `webhook-file-${id}`;
    const account = `webhook-account-${id}`;
    let releaseLock: (() => Promise<void>) | undefined;

    beforeAll(async () => {
      releaseLock = await lockTestDatabase(db, adminTestLockKey);
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      if (!tier) throw new Error("Missing default quota tier");
      await db.insert(users).values({
        id: user,
        name: user,
        email: `${user}@example.test`,
        tierId: tier.id,
      });
      await db.insert(storageNodes).values({
        id: node,
        name: node,
        ...r2Fixture("http://127.0.0.1:1", "integration"),
        accessKeyEncrypted: encryptSecret("fixture-access", master ?? ""),
        secretKeyEncrypted: encryptSecret("fixture-secret", master ?? ""),
      });
      await db.insert(mediaFiles).values({
        id: file,
        userId: user,
        storageNodeId: node,
        objectKey: file,
        originalFilename: "fixture.mp4",
        mimeType: "video/mp4",
        sizeBytes: 30n,
        status: "ready",
      });
      await db.insert(socialAccounts).values({
        id: account,
        userId: user,
        platform: platformSchema.enum.tiktok,
        platformAccountId: account,
        username: "fixture",
        displayName: "Fixture",
        accessTokenEncrypted: encryptSecret("fixture-oauth", master ?? ""),
      });
    }, 30_000);

    afterAll(async () => {
      try {
        await db
          .delete(systemSettings)
          .where(eq(systemSettings.key, "platform_tiktok"));
        await db.delete(socialAccounts).where(eq(socialAccounts.id, account));
        await db.delete(mediaFiles).where(eq(mediaFiles.id, file));
        await db.delete(storageNodes).where(eq(storageNodes.id, node));
        await db.delete(users).where(eq(users.id, user));
      } finally {
        await releaseLock?.();
        await db.$client.end();
      }
    });

    it("verifies TikTok callbacks and isolates rechecks from submission", async () => {
      await webhookCases(db, origin ?? "", master ?? "", user, account, file);
    });
  },
);
